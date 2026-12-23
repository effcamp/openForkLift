import { sendFood } from '../../lib/food-waiting.ts'
import { settleMedia } from '../../lib/media-owed.ts'
import { mediaStore, mediaStoreInUse } from '../../lib/media-store.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { disablePush, pushSupported } from '../../lib/push.ts'
import { forgetRemote } from '../../lib/remote.ts'
import { dropSaveFile } from '../../lib/save-file.ts'
import { trpcClient } from '../../lib/trpc.ts'
import { setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { freshState } from './defaults.ts'
import { owedResult, withActive, withCopy } from './kept.ts'
import { dropOld } from './move.ts'
import { localChanged, owes } from './owed.ts'
import { NO_DEVICE, save, saveNow, tellPhone, write } from './save.ts'
import { register } from './saving.ts'
import { newSession, tellFood } from './session.ts'
import { type LeaveResult, type Save, type Stashes, type Unsynced } from './types.ts'
import { keptHashes } from '@forklift/core/media-refs'
import { declaredNow } from '@forklift/core/synced'

// In a request of its own: what else is being asked must not share a sign-out's fate.
export const ALONE = { context: { alone: true } }

export function askLogout() {
  return trpcClient.auth.logout.mutate(undefined, ALONE)
}

// Before a sign-out decides anything: a sync asked for now has ended, and what was edited meanwhile has gone too. Also with
// nothing to send: a server put back to an earlier backup may have lost what it once confirmed, and only asking it tells
// (#502). Then the food that waits (lib/food-waiting.ts), and the photos and videos, get one more try (lib/media-owed.ts, at most a minute): they are owed
// exactly like a change is. False when the server could not say whether it still has what it once confirmed.
export async function settle(ctx: Ctx): Promise<boolean> {
  while (ctx.syncing) await ctx.syncing
  // Never throws: an owed copy stays owed when it does not land.
  for (let i = 0; i < 5; i++) {
    await ctx.get().pushState()
    if (ctx.get().sync.lastError || !owes(ctx)) break
  }
  if (!ctx.get().sync.lastError) await sendFood()
  await settleMedia(ctx.get().S)
  return !ctx.get().sync.lastError
}

// What a sign-out keeps aside on this device: all of the copy when something is owed. On a phone also when the server could
// not be asked (no connection, or one put back to before this phone was paired, which refuses it): this may be the
// only copy of what that server lost. A browser may be shared, and keeps nothing it does not know to be owed.
// Otherwise the workout running here, and whose the food is that waits.
function whatIsNeeded(ctx: Ctx, owed: boolean, sure: boolean): Stashes {
  return owed || (MOBILE && !sure) ? withCopy(ctx) : withActive(ctx)
}
/** Whether the copy itself owes something, not only the food that waits beside it. A reset does with nothing left to send. */
const copyOwes = (ctx: Ctx, { count, media }: Unsynced) => count !== 0 || !!media || localChanged(ctx)

/** What a sign-out leaves here: an empty copy that is nobody's, never edited, and what is kept aside. */
function signedOut(ctx: Ctx, stashes: Stashes, unpair: boolean): Save {
  return {
    ...NO_DEVICE,
    v: 2,
    knows: declaredNow(),
    S: freshState(),
    sync: null,
    user: null,
    guest: unpair,
    stashes,
    pairing: unpair ? null : ctx.device.pairing,
    logoutOwed: !MOBILE, // until the server answers
    old: ctx.device.old,
    lastSynced: 0,
    skew: ctx.clockSkew,
    taken: ctx.taken
  }
}

/** The save goes over to `out` in one write, before anything else of a sign-out is done: stopped before it, this device
    is still signed in, with all it had, and after it, signed out, with all that had to be kept. False when there was no
    room for that, and nothing has changed. */
async function saveSignedOut(ctx: Ctx, out: Save): Promise<boolean> {
  ctx.leaving = out
  if (await write(ctx)) return true
  // With nothing to keep, a full disk is no reason to stay: the file makes the room for an empty one.
  if (MOBILE && !Object.keys(out.stashes).length) {
    await dropSaveFile().catch(() => {})
    if (await write(ctx)) return true
  }
  ctx.leaving = null
  void saveNow(ctx)
  return false
}

/** The same in memory. */
export async function clearLocalSession(
  ctx: Ctx,
  { S, sync, user, lastSynced, skew: _, taken: _t, lately: _l, v: _v, ...device }: Save
) {
  const hadMedia = keptHashes(ctx.get().S).size > 0
  ctx.leaving = null
  ctx.offlineChanges = false // a push the previous account owed is not this one's to announce
  ctx.adoptHold = ctx.rejoined = false
  ctx.recs = sync
  ctx.device = device
  register(S)
  ctx.set({ S, user })
  newSession(ctx)
  tellFood(ctx)
  setSync(ctx, { offline: false, auth: false, lastError: null, pending: false, held: false, lastSynced })
  save(ctx)
  tellPhone(ctx, true) // no reminders of an account that has left
  if (device.old) {
    try {
      await dropOld()
      ctx.device = { ...ctx.device, old: false }
      save(ctx)
    } catch {
      /* the next sync tries again */
    }
  }
  // The account's photos and videos go with its copy (a shared device keeps nothing of it),
  // except the ones a stash still refers to — whatever was pending is in a stash by now
  // (signOut refuses otherwise) and comes back with it. A file picked from here on is kept.
  // Also when the copy refers to no media any more: a photo removed in the last hour, or one whose
  // exercise was deleted, is still in the store until the local clean-up's grace has passed,
  // and on a shared device it must not outlast the sign-out. The app's sync opens the store at
  // start (lib/media-sync.ts), so there this always runs; only a store nothing has opened is
  // left alone, since nothing can have been put into it.
  if (hadMedia || mediaStoreInUse()) {
    const kept = Object.values(device.stashes).flatMap(e => [...keptHashes(e?.state)])
    mediaStore.retainOnly(new Set(kept), { keepPutAfter: Date.now() }).catch(() => {})
  }
}

// A sign-out ends the rest and the hold running on this device: the countdown must not go on
// over the sign-in screen, or ring for an account that has left. Before the logout request,
// while the session can still call the server push off. A hold hands back what it held first.
export async function stopTimers() {
  try {
    const ui = (await import('../useUI.ts')).useUI.getState()
    ui.abandonWork?.()
    ui.stopRest?.()
  } catch {
    /* no timers to stop */
  }
}

// A signed-out browser must stop getting the account's reminders and rest alerts. Web only (the
// phones have no service worker), skipped where notifications were never allowed, and a failure
// never holds up the sign-out (a row whose browser side did go is pruned on the server's next send).
export const DROP_PUSH_WAIT_MS = 1500

export async function dropPush() {
  if (MOBILE || !pushSupported() || Notification.permission !== 'granted') return
  // At most a moment's wait (review 1.4.6): offline, the service worker and the request could
  // hold the sign-out for 8 s and the button looked dead. What has not finished by then goes on
  // by itself; the server also drops a subscription it can no longer deliver to.
  await Promise.race([disablePush().catch(() => {}), new Promise(r => setTimeout(r, DROP_PUSH_WAIT_MS))])
}

/* Signing out wipes this device's copy — never while it holds changes the server has not
   seen. After one more push, if anything is still owed, nothing is wiped and the result
   says so: { owed: true, count } (see unsyncedChanges), for the screen to offer a retry, an
   export, or going ahead anyway. `force` goes ahead: the owed copy is kept aside on this
   device (withCopy) and comes back when it next reaches this server as this account. If
   even that cannot be written, nothing is wiped ({ owed, count, stashed: false }).
   Otherwise { owed: false } or { owed: true, count, stashed: true }, signed out. A workout
   running here is kept aside either way (withActive), and the rest and hold timers stop. */
export function signOut(ctx: Ctx, { force = false } = {}) {
  return leave(ctx, { force })
}

interface Leave {
  force?: boolean
  /** The phone lets go of its server as well. */
  unpair?: boolean
  /** The server has ended every session of the account, this one too (signOutAll). */
  everywhere?: boolean
}
async function leave(ctx: Ctx, { force = false, unpair = false, everywhere = false }: Leave): Promise<LeaveResult> {
  const sure = await settle(ctx)
  const left = ctx.get().unsyncedChanges()
  if (left.owed && !force) return owedResult(left)
  await stopTimers()
  // Not swallowed: if it fails the sessions elsewhere are all still valid, and wiping this device's copy would sign the
  // user out of the one place that did not reach. The caller reports it.
  if (everywhere) await trpcClient.auth.logoutAll.mutate(undefined, ALONE)
  const out = signedOut(ctx, whatIsNeeded(ctx, copyOwes(ctx, left), sure), unpair)
  const { S } = ctx.get()
  if (!(await saveSignedOut(ctx, out))) return owedResult(left, { stashed: false })
  await dropPush() // while the session can still tell the server which row is this browser's
  // The device is signed out either way. A request that did not get through leaves the cookie
  // behind, still valid, so the logout is owed until the server answers it (see boot).
  if (
    everywhere ||
    (await askLogout().then(
      () => true,
      () => false
    ))
  )
    out.logoutOwed = false
  // Edited while the server was asked, by a tap on the notification or the watch: that is kept as well.
  if (ctx.get().S !== S) out.stashes = whatIsNeeded(ctx, copyOwes(ctx, ctx.get().unsyncedChanges()), sure)
  await clearLocalSession(ctx, out)
  return left.owed ? owedResult(left, { stashed: true }) : { owed: false }
}

// Unpairs the phone the way signOut does: never with changes the server has not seen, unless
// `force` keeps them aside first. Same result as signOut; the phone stays paired when that
// comes back owed and not stashed. The connect screen comes next.
export async function disconnectServer(ctx: Ctx, { force = false }: { force?: boolean } = {}) {
  const r = await leave(ctx, { force, unpair: true })
  if (r.owed && !r.stashed) return r
  await forgetRemote()
  setSync(ctx, { server: null })
  // The connect screen again, but not the first-start permission steps after it.
  ctx.set({ ready: true, needsMobileOnboarding: true, onboardingAgain: true })
  return r
}

// "Sign out everywhere": the server bumps this profile's session version, which kills every
// session it has on any device — this browser included, so the app has to end up exactly
// where a normal signOut leaves it, under the same rule about changes still owed.
export function signOutAll(ctx: Ctx, { force = false } = {}) {
  return leave(ctx, { force, everywhere: true })
}
