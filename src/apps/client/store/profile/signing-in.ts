import type { AskDeviceData } from './types.ts'
import { connect, normalizeServerUrl } from '../../lib/remote.ts'
import { trpcClient } from '../../lib/trpc.ts'
import { asideOldFood } from '../../lib/food-waiting.ts'
import { adoptOwed, noteAdopt } from './adoption.ts'
import { setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { freshState } from './defaults.ts'
import { keepForPrevious, tellKeptElsewhere } from './kept.ts'
import { isOwnCopy } from './records.ts'
import { save, saveNow, stopTimer } from './save.ts'
import { persist } from './saving.ts'
import { newSession, setPairedBase, tellFood } from './session.ts'
import { tellOldFood } from './set-aside.ts'
import { hadIn } from './since.ts'
import { type Config, type User } from './types.ts'

// Who is signed in. Typed loosely: whatever answers instead of the server must not sign anyone in.
export function askMe(): Promise<{ user?: User | null }> {
  return trpcClient.auth.me.query()
}

// Choosing to go on without a server ends whatever was said about the last one.
export function setGuest(ctx: Ctx, guest: boolean) {
  if (guest !== ctx.device.guest) {
    ctx.device = { ...ctx.device, guest }
    save(ctx)
  }
  ctx.set({})
  if (guest) setSync(ctx, { auth: false, offline: false, lastError: null })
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

// `adopt` (a sign-in, a pairing): adoptProfile follows and
// decides what becomes of this copy; until it has, nothing is pulled or pushed (Device.adopt).
export function setUser(ctx: Ctx, u: User | null, { adopt = false }: { adopt?: boolean } = {}) {
  const was = ctx.get().user?.id ?? null
  if (u) takeAccount(ctx, u, adopt)
  else {
    ctx.rejoined = false
    ctx.adoptHold = false
  }
  ctx.set({ user: u })
  save(ctx)
  // Another account, or none: what is in flight was for the previous one (GHSA-656w-p99j-x8hf).
  if ((u?.id ?? null) !== was) newSession(ctx)
  tellFood(ctx)
  if (u) tellOldFood(ctx, asideOldFood(u.id))
  setSync(ctx, { held: ctx.adoptHold })
}

// The local copy belongs to whoever last signed in here. When a session expires or is
// revoked elsewhere, boot() only drops the user and the data stays; a different profile
// signing in next must not inherit it (handOver). A proper sign-out clears the owner, so a guest's
// data still moves into a freshly created profile. The same account coming back — a
// phone paired again, a browser signed in again — is remembered for adoptProfile.
function takeAccount(ctx: Ctx, u: User, adopt: boolean) {
  const { owner, adopt: m } = ctx.device
  // Not while a sign-in's question is still open: the copy is the guest's then, whoever is written as its owner.
  ctx.rejoined = owner === u.id && (m?.uid !== u.id || m.rejoined)
  const other = !!owner && owner !== u.id
  const wasHeld = ctx.adoptHold // the hold of the account signed in so far, before this one's goes on
  const own = other && isOwnCopy(ctx, owner)
  holdFor(ctx, u, adopt) // before anything else can run: a poll, a resume, a debounced push
  if (other) handOver(ctx, owner, { wasHeld, own })
  // The mark, with what this copy holds now: what the question is about. Whatever is edited later is the
  // account's own (since.ts).
  if (adopt)
    noteAdopt(ctx, {
      uid: u.id,
      rejoined: ctx.rejoined,
      had: hadIn(ctx.get().S)
    })
  // This sign-in's cookie replaced the one a failed sign-out left behind.
  ctx.device = { ...ctx.device, owner: u.id, ownerName: u.name || '', guest: false, logoutOwed: false }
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
function holdFor(ctx: Ctx, u: User, adopt: boolean) {
  if (adopt) {
    ctx.adoptHold = true
    stopTimer(ctx.pushTm)
    ctx.pushTm = null
    return
  }
  const m = ctx.device.adopt
  if (m && m.uid !== u.id) noteAdopt(ctx, null)
  ctx.adoptHold = !!m && m.uid === u.id
}

// Another account's copy is here: it must not go into this one (pullState would push it there, and
// carry the in-progress workout along). What it still owed its own account is kept aside for that
// account first, then this one starts from an empty copy.
function handOver(ctx: Ctx, owner: string, was: { wasHeld: boolean; own: boolean }) {
  keepForPrevious(ctx, owner, was)
  ctx.recs = null
  ctx.offlineChanges = false // a push the previous account owed is not this one's to announce
  persist(ctx, freshState(), false, false)
  setSync(ctx, { pending: false, lastSynced: 0, lastError: null })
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
  setPairedBase(ctx, normalizeServerUrl(url))
  setSync(ctx, { server: ctx.device.pairing?.base ?? null })
  await ctx.get().refreshConfig() // what this server offers (guest mode, tokens) — see boot()
  // The check of every half minute goes on with a sign-in too (resumeAdoption). Where it was through before that answer, this
  // copy is the account's already: asked about again, it would be taken for a guest's.
  if (adoptOwed(ctx)) await ctx.get().adoptProfile(ask)
  tellKeptElsewhere(ctx)
  await saveNow(ctx) // this account's copy is saved before anything else can happen
  // Paired from the first-launch screen: the permission steps come next. From Settings later
  // on, nothing new is asked here.
  ctx.set(st => ({
    needsMobileOnboarding: false,
    onboardingAgain: false,
    permSteps: st.permSteps || (st.needsMobileOnboarding && !st.onboardingAgain)
  }))
}
