import type { AskDeviceData } from './types.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { connect, normalizeServerUrl } from '../../lib/remote.ts'
import { trpcClient } from '../../lib/trpc.ts'
import { preOf } from './adoption.ts'
import { setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { freshState } from './defaults.ts'
import { isOwnCopy, keepForPrevious } from './kept.ts'
import { forgetSync } from './leaving.ts'
import { nativePersist } from './phone-file.ts'
import { persist, stopTimer } from './saving.ts'
import { newSession, setPairedBase } from './session.ts'
import { KEY, logoutOwed, readAdopt, writeAdopt } from './storage.ts'
import { syncFromSaved } from './tabs.ts'
import { type Config, type User } from './types.ts'

// Who is signed in. Typed loosely: whatever answers instead of the server must not sign anyone in.
export function askMe(): Promise<{ user?: User | null }> {
  return trpcClient.auth.me.query()
}

export function isGuest() {
  return localStorage.getItem('gym_guest') === '1'
}

// Choosing to go on without a server ends whatever was said about the last one.
export function setGuest(ctx: Ctx, v: boolean) {
  if (v) localStorage.setItem('gym_guest', '1')
  else localStorage.removeItem('gym_guest')
  ctx.set({})
  if (v) setSync(ctx, { auth: false, offline: false, lastError: null })
}

export async function loadConfig(ctx: Ctx) {
  if (ctx.get().config) return ctx.get().config
  return ctx.get().refreshConfig()
}

// Always asks. The cached copy is right for one boot, but an admin can switch a feature on
// while a paired phone sits on the setup screen — that screen wants today's answer.
// Two callers that ask at once get one request: signing in re-asks (setUser) and the pairing
// flow awaits a refresh of its own immediately after, and there is one answer to have.
export async function refreshConfig(ctx: Ctx) {
  if (ctx.configFetch) return ctx.configFetch
  ctx.configFetch = (async () => {
    try {
      const c: Config = await trpcClient.system.config.query()
      ctx.set({ config: c })
      return c
    } catch {
      return null
    } finally {
      ctx.configFetch = null
    }
  })()
  return ctx.configFetch
}

// `adopt` (a sign-in, a pairing — { alwaysAsk } for a device link): adoptProfile follows and
// decides what becomes of this copy; until it has, nothing is pulled or pushed (ADOPT_KEY).
export function setUser(ctx: Ctx, u: User | null, { adopt }: { adopt?: Adopt } = {}) {
  const was = ctx.get().user?.id ?? null
  if (u) takeAccount(ctx, u, adopt)
  else {
    ctx.rejoined = false
    ctx.adoptHold = false
    localStorage.removeItem('gym_user')
  }
  ctx.set({ user: u })
  // Another account, or none: what is in flight was for the previous one (GHSA-656w-p99j-x8hf).
  if ((u?.id ?? null) !== was) newSession(ctx)
  setSync(ctx, { held: ctx.adoptHold })
}

type Adopt = boolean | { alwaysAsk?: boolean }

// The local copy belongs to whoever last signed in here. When a session expires or is
// revoked elsewhere, boot() only drops the user and the data stays; a different profile
// signing in next must not inherit it (handOver). A proper sign-out clears the owner, so a guest's
// data still moves into a freshly created profile. The same account coming back — a
// phone paired again, a browser signed in again — is remembered for adoptProfile.
function takeAccount(ctx: Ctx, u: User, adopt: Adopt | undefined) {
  const owner = localStorage.getItem('gym_owner')
  // Not while a sign-in's question is still open: the copy is the guest's then, whoever is written as its owner.
  const m = readAdopt()
  ctx.rejoined = owner === u.id && (m?.uid !== u.id || m.rejoined)
  const other = !!owner && owner !== u.id
  const wasHeld = ctx.adoptHold // the hold of the account signed in so far, before this one's goes on
  const own = other && isOwnCopy(ctx, owner)
  holdFor(ctx, u, adopt) // before anything else can run: a poll, a resume, a debounced push
  // What another tab of this browser saved under the copy's owner so far is this copy's
  // too: the question below is about it, and from here on this tab joins only the
  // account's saves (seenOwner).
  syncFromSaved(ctx)
  if (other) handOver(ctx, owner, u, { wasHeld, own })
  // The mark, with the names of what this copy holds now (`pre`) — what the question is
  // about; whatever is logged later belongs to the account (runAdopt).
  if (adopt)
    writeAdopt({
      uid: u.id,
      rejoined: ctx.rejoined,
      alwaysAsk: typeof adopt === 'object' && !!adopt.alwaysAsk,
      pre: preOf(ctx.get().S)
    })
  ownCopy(ctx, u)
  ctx.handedOver = false
  localStorage.setItem('gym_user', JSON.stringify(u))
  localStorage.removeItem('gym_guest')
  logoutOwed(false) // this sign-in's cookie replaced the one a failed sign-out left behind
  // A profile created here (no question: this copy becomes it) is saved once under its owner
  // now. Another tab of this browser takes only a copy saved under the new owner, and went
  // blank until this one happened to save something (takeSaved).
  if (!adopt && !other && owner !== u.id) persist(ctx, ctx.get().S, false, false)
  // The file follows at once, as the new account's: until then it holds the previous one's.
  if (other && MOBILE) void nativePersist(ctx, true)
  // The server adds its session-only keys (API tokens, MCP, integrations…) to system.config
  // only for a session, and says whether it saw one in `signed_in`. A copy fetched before
  // this sign-in (boot's, or the login screen asking for invite_only) lacks them until the
  // next reload. Ask again, unawaited: nothing on this path waits for the answer.
  const { config } = ctx.get()
  if (config && config.signed_in !== true) void ctx.get().refreshConfig()
}

// A sign-in that asks about this copy holds sync until it is answered. Boot signing the account back
// in holds it only for an adoption the account still owes (resumeAdoption); one another account left
// behind is void.
function holdFor(ctx: Ctx, u: User, adopt: Adopt | undefined) {
  if (adopt) {
    ctx.adoptHold = true
    stopTimer(ctx.pushTm)
    ctx.pushTm = null
    return
  }
  const m = readAdopt()
  if (m && m.uid !== u.id) writeAdopt(null)
  ctx.adoptHold = !!m && m.uid === u.id
}

// Another account's copy is here: it must not go into this one (pullState would push it there, and
// carry the in-progress workout along). What it still owed its own account is kept aside for that
// account first, then this one starts from an empty copy.
function handOver(ctx: Ctx, owner: string, u: User, was: { wasHeld: boolean; own: boolean }) {
  keepForPrevious(ctx, owner, was)
  forgetSync(ctx)
  localStorage.removeItem(KEY)
  // The new owner before the new copy, as on a sign-out: another tab still holding the
  // previous account's copy must not join it into this one (QA 2026-10-06).
  ownCopy(ctx, u)
  persist(ctx, freshState(), false, true, false)
  setSync(ctx, { pending: false, lastSynced: 0, lastError: null })
}

// The saved copy is this account's, and this tab joins the account's saves like any tab opened on
// it: one opened after the sign-in saves under the new owner, and a tab still comparing against the
// old one took no part until it had saved itself, then wrote its copy over theirs (joinSaved).
function ownCopy(ctx: Ctx, u: User) {
  localStorage.setItem('gym_owner_name', u.name || '')
  localStorage.setItem('gym_owner', u.id)
  ctx.seenOwner = u.id
}

// Signs the phone in with the owner's password (or creates the server's profile, with
// `name`) and switches this device over to that account, same as signing in on the web does:
// the same account coming back merges what the phone kept (adoptProfile).
export async function connectToServer(
  ctx: Ctx,
  url: string,
  password: string,
  ask?: AskDeviceData | null,
  { name = '' }: { name?: string } = {}
) {
  const user = await connect(url, password, { name }) // throws on a bad URL or password: the caller shows it
  await ctx.get().afterConnect(user, url, ask)
}

export async function afterConnect(ctx: Ctx, user: unknown, url: string, ask?: AskDeviceData | null) {
  // The account first, the address after: a copy another account still owed is kept aside
  // for it under the server it belongs to, not the one being paired.
  ctx.get().setUser(user as User, { adopt: true })
  if (ctx.keeping) {
    await ctx.keeping
    ctx.keeping = null
  }
  setPairedBase(ctx, normalizeServerUrl(url))
  setSync(ctx, { server: ctx.pairedBase })
  await ctx.get().refreshConfig() // what this server offers (guest mode, tokens) — see boot()
  await ctx.get().adoptProfile(ask)
  await nativePersist(ctx, true) // the file holds this account's copy before anything else can happen
  // Paired from the first-launch screen: the permission steps come next. From Settings later
  // on, nothing new is asked here.
  ctx.set(st => ({
    needsMobileOnboarding: false,
    onboardingAgain: false,
    permSteps: st.permSteps || (st.needsMobileOnboarding && !st.onboardingAgain)
  }))
}
