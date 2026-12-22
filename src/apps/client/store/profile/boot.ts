import { pushSoon } from './saving.ts'
import { tellSetAside } from './set-aside.ts'
import { takeAsideAtStart } from './loading.ts'
import type { StoreState } from './types.ts'
import { setRemoteAuth, type ApiError } from '../../lib/api.ts'
import { loadCfAccess } from '../../lib/cf-access.ts'
import { DEMO, DEMO_SEEDED } from '../../lib/demo.ts'
import { MOBILE, nativeLoad, syncReminder } from '../../lib/mobile.ts'
import { loadRemote, type Pairing } from '../../lib/remote.ts'
import { adoptOwed } from './adoption.ts'
import { restampTz } from './checks.ts'
import { failed, setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { applyStash } from './kept.ts'
import { askLogout } from './leaving.ts'
import { markOwed, owes } from './owed.ts'
import { nativePersist, restoreFromMirror, takeMirror, unreadFile } from './phone-file.ts'
import { setPairedBase } from './session.ts'
import { askMe } from './signing-in.ts'
import { logoutOwed, ownerNow } from './storage.ts'
import { type User } from './types.ts'
import { type State } from '@forklift/core/model'

// Boot: ask the server who we are, then pull.
export async function boot(ctx: Ctx) {
  if (DEMO && !MOBILE) return bootDemo(ctx)
  if (!MOBILE) return bootBrowser(ctx)
  // Mobile build: paired to a server (lib/remote.ts), it behaves like the signed-in web flow,
  // restoring from the file mirror first (the durable copy; localStorage may have been
  // evicted since the last run). Not paired, it restores the mirror and shows the connect screen.
  const remote = await loadRemote()
  // Before the first request: a server behind Cloudflare Access answers nothing without it.
  await loadCfAccess({ pairedBase: remote?.mode === 'remote' ? remote.base : '' })
  return remote?.mode === 'remote' ? bootPaired(ctx, remote) : bootUnpaired(ctx)
}

async function bootPaired(ctx: Ctx, remote: Pairing) {
  setRemoteAuth(remote.base, remote.token)
  setPairedBase(ctx, remote.base || null)
  setSync(ctx, { server: ctx.pairedBase })
  await restoreFromMirror(ctx, remote)
  try {
    ctx.get().setUser(whoIs(await askMe())) // also catches a token revoked elsewhere (sign out everywhere)
    // The paired server's system.config, the same one the web boot reads.
    await ctx.get().loadConfig()
    // Closed with the pairing's question still open: asked again, and nothing is pulled
    // or pushed until it is answered — this copy may still be the one from before pairing.
    if (adoptOwed(ctx)) {
      void syncReminder(ctx.get().S)
      finishBoot(ctx)
      // The adoption applies what the pull would have (its stash included); the reminder
      // then follows the copy it settled on.
      void ctx
        .get()
        .resumeAdoption()
        .then(() => syncReminder(ctx.get().S))
      return
    }
    await ctx.get().pullState()
    if (!ctx.get().sync.lastError) await applyStash(ctx) // only once the server really answered
  } catch (e) {
    // Whatever the answer — no network, a server error, a token the server no longer
    // accepts — the pairing, this copy and the account all stay, and what is owed stays
    // owed. A refused token used to unpair the phone on the spot while it went on showing
    // the account: every change after that "synced" into the app's own files (see
    // lib/api.ts) and was gone on the next Disconnect. Now the screens say the server
    // refuses this phone, and pairing it again merges what it kept.
    ctx.get().setUser((remote.user as User | null | undefined) || ctx.get().user)
    failed(ctx, e, { pending: owes(ctx) })
  }
  void syncReminder(ctx.get().S)
  finishBoot(ctx)
}

async function bootUnpaired(ctx: Ctx) {
  setRemoteAuth('', null)
  const { user } = ctx.get()
  // With an account here, the file is only taken as a paired phone takes it: this account's own copy, and a later
  // one. The emptied copy of the last sign-out is neither. It is still there when the disk was full at the sign-in,
  // which then could not save the pairing either, and taken for this phone's edits it deleted everything on the
  // server (#502).
  const taken = user ? await restoreFromMirror(ctx, { user }) : await takeLocalMirror(ctx)
  // First run after an update from a file-less version, or a file that is not this copy's: seed the mirror.
  if (!taken && hasData(ctx.get().S)) void nativePersist(ctx, true)
  if (user) {
    // A phone that lost its pairing to a refused token under an earlier version: that boot
    // dropped the pairing file — address and token with it — but not the account, and every
    // push since "landed" on the WebView's own asset server. No other path leaves an
    // account in local mode (Disconnect and "keep it on this phone" both leave none), so
    // this is that phone. What it holds stays owed, and the screens say it has to be paired
    // again; the address is gone, so pairing asks for it.
    markOwed(ctx, true)
    failed(ctx, { status: 0, code: 'not-paired' }, { pending: true })
  } else ctx.get().setGuest(true)
  void syncReminder(ctx.get().S)
  // Not paired and no account: the connect screen. What this phone kept (a phone that was
  // in the old local mode, or one disconnected with changes kept aside) stays, and
  // connecting asks about it (adoptProfile).
  finishBoot(ctx, { needsMobileOnboarding: !ctx.get().user })
}

// The file of a phone without an account. False when the copy here is the later one, or the only one with something in it.
async function takeLocalMirror(ctx: Ctx): Promise<boolean> {
  const saved = (await nativeLoad(unreadFile(ctx, ownerNow()))) as Partial<State> | null
  const { S } = ctx.get()
  if (!saved || (hasData(S) && (!hasData(saved) || (saved._ts || 0) < (S._ts || 0)))) return false
  takeMirror(ctx, saved)
  return true
}

// Demo build (GitHub Pages): no backend at all — seed once, stay in guest mode.
async function bootDemo(ctx: Ctx) {
  if (!localStorage.getItem(DEMO_SEEDED)) {
    localStorage.setItem(DEMO_SEEDED, '1')
    await ctx.get().resetDemo()
  }
  ctx.get().setGuest(true)
  finishBoot(ctx)
}

async function bootBrowser(ctx: Ctx) {
  // The browser has no "continue without account" any more (one profile per server, signed
  // in): a browser still in guest mode from before goes to the sign-in screen, and signing in
  // asks about what it kept here (adoptProfile). Only the phone's local mode and the demo
  // build stay local.
  ctx.get().setGuest(false)
  const config = ctx.get().loadConfig()
  // Who is signed in is asked in the same request, when this browser has an account to ask about
  // and no sign-out to finish first.
  const asked = ctx.get().user && !logoutOwed() ? askMe() : null
  asked?.catch(() => {}) // read below, or not at all
  const cfg = await config
  // A sign-out that could not reach the server: finish it first. Still unanswered, the
  // browser stays signed out rather than adopt the session it left behind.
  if (logoutOwed() && !(await finishSignOut())) {
    finishBoot(ctx)
    return
  }
  try {
    // Nobody is signed in and the server has just said so (`signed_in` in system.config, made
    // with the same cookie auth.me would read): asking anyway only earns the 401 every
    // guest's start used to print in the console as an error. Skipped on a plain `false`
    // alone: a server from before the flag, or one that did not answer, is asked as before.
    if (cfg?.signed_in === false) throw Object.assign(new Error('not signed in'), { status: 401 })
    ctx.get().setUser(whoIs(await (asked ?? askMe())))
    // Closed with the sign-in's question still open: asked again once the app is up (see the
    // phone's boot above); the adoption applies the stash, the timezone follows its copy.
    if (adoptOwed(ctx)) {
      finishBoot(ctx)
      void ctx
        .get()
        .resumeAdoption()
        .then(() => {
          if (!ctx.adoptHold) restampTz(ctx)
        })
      return
    }
    await ctx.get().pullState()
    if (!ctx.get().sync.lastError) await applyStash(ctx) // only once the server really answered
    restampTz(ctx)
  } catch (e) {
    notSignedIn(ctx, e as Partial<ApiError>)
  }
  finishBoot(ctx)
}

// The account in the server's answer; whatever else answered in its place signs nobody in.
function whoIs(me: { user?: User | null }): User {
  if (!me.user?.id) throw Object.assign(new Error('no user'), { status: 200, code: 'bad-response' })
  return me.user
}

/** The sign-out this browser still owes the server. False while it is still unanswered. */
async function finishSignOut(): Promise<boolean> {
  try {
    await askLogout()
    logoutOwed(false)
  } catch {
    /* owed until it is answered */
  }
  return !logoutOwed()
}

function notSignedIn(ctx: Ctx, e: Partial<ApiError>) {
  if (e.status !== 401 || e.code === 'cf-access') {
    // Started without a network (a home-screen app reopened in the gym's basement), or
    // behind a proxy answering for the server: keep the signed-in copy and say so from the
    // first screen, not only after the first failed push.
    if (ctx.get().user) failed(ctx, e, { pending: owes(ctx) })
    return
  }
  // The session ended (expired, revoked, signed out everywhere): back to the sign-in
  // screen, which says so. The copy stays here with its owner, and signing in again as the
  // same account merges it (adoptProfile). A later reload still says so while that copy
  // owes its account changes — the user is gone by then, the owner and the copy are not —
  // unless whoever is here chose to go on as a guest.
  const kept = !!ctx.get().user || (!ctx.get().isGuest() && !!localStorage.getItem('gym_owner') && owes(ctx))
  ctx.get().setUser(null)
  if (kept) failed(ctx, e, { pending: owes(ctx) })
}

// Boot's last step: from here on changes push, and one made during boot goes now.
export function finishBoot(ctx: Ctx, extra: Partial<StoreState> = {}) {
  ctx.set({ ready: true, ...extra })
  tellSetAside(ctx, takeAsideAtStart())
  if (ctx.pushPending && ctx.get().user) pushSoon(ctx)
  ctx.pushPending = false
}
