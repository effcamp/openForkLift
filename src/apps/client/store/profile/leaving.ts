import { settleMedia } from '../../lib/media-owed.ts'
import { mediaStore, mediaStoreInUse } from '../../lib/media-store.ts'
import { MOBILE, nativeDrop } from '../../lib/mobile.ts'
import { disablePush, pushSupported } from '../../lib/push.ts'
import { forgetRemote } from '../../lib/remote.ts'
import { trpcClient } from '../../lib/trpc.ts'
import { releaseAdopt } from './adoption.ts'
import { setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { freshState } from './defaults.ts'
import { owedResult, readStashes, stashActive, stashOwed } from './kept.ts'
import { saveNow } from './phone-file.ts'
import { persist } from './saving.ts'
import { setPairedBase } from './session.ts'
import { DIRTY_KEY, KEY, RECORDS_KEY, SYNCED_AT_KEY, OLD_SYNC_KEY, logoutOwed } from './storage.ts'
import { syncFromSaved } from './tabs.ts'
import { keptHashes } from '@forklift/core/media-refs'

// In a request of its own: what else is being asked must not share a sign-out's fate.
export const ALONE = { context: { alone: true } }

export function askLogout() {
  return trpcClient.auth.logout.mutate(undefined, ALONE)
}

// Before a sign-out decides anything: the pull on its way has landed, every push asked
// for — including one queued behind the push in flight — has run, and with nothing left to send the server was asked once more. Then the photos and videos
// still waiting get one more try (lib/media-owed.ts, at most a minute): they are owed exactly
// like a change is. False when the server could not say whether it still has what it once confirmed.
export async function settle(ctx: Ctx): Promise<boolean> {
  syncFromSaved(ctx) // what another tab of this browser saved and has not sent counts too
  if (ctx.pulling) await ctx.pulling
  await ctx.get().pushState() // never throws — an owed copy stays owed when it does not land
  while (ctx.pushing) await ctx.pushing
  const sure = await askOnceMore(ctx)
  await settleMedia(ctx.get().S)
  return sure
}

async function askOnceMore(ctx: Ctx): Promise<boolean> {
  // With nothing owed the copy goes, and a server put back to an earlier backup may have lost what it once
  // confirmed: only asking it tells (#502). What is owed keeps the copy anyway.
  if (ctx.get().unsyncedChanges().owed) return true
  await ctx.get().pullState()
  return !ctx.get().sync.lastError
}

// What a sign-out keeps aside on this device: all of the copy when something is owed. On a phone also when the server could
// not be asked (no connection, or one put back to before this phone was paired, which refuses it): this may be the
// only copy of what that server lost. A browser may be shared, and keeps nothing it does not know to be owed.
// Otherwise the workout running here. False when that could not be written.
function keepWhatIsNeeded(ctx: Ctx, owed: boolean, sure: boolean) {
  return owed || (MOBILE && !sure) ? stashOwed(ctx) : stashActive(ctx)
}

// Forget where this device stood with the server — a different account, a sign-out. The copy
// that replaces it owes nothing.
export function forgetSync(ctx: Ctx) {
  ctx.meta.set(ctx.get().S, { owed: false })
  ctx.offlineChanges = false // a push the previous account owed is not this one's to announce
  try {
    for (const k of [OLD_SYNC_KEY, DIRTY_KEY, SYNCED_AT_KEY, RECORDS_KEY]) localStorage.removeItem(k)
  } catch {
    /* nothing to keep */
  }
  ctx.recs = null
  ctx.recsUnsaved = false
}

// Everything a sign-out leaves behind on this device, whichever way it was triggered. The owner
// goes before the wiped copy is written: another tab must learn that the copy is nobody's before
// it sees the new copy, or it joins its own copy of the account into it (QA 2026-10-06).
export function clearLocalSession(ctx: Ctx) {
  const hadMedia = keptHashes(ctx.get().S).size > 0
  ctx.get().setUser(null)
  localStorage.removeItem('gym_guest')
  forgetSync(ctx)
  releaseAdopt(ctx) // the copy it was about is gone
  localStorage.removeItem(KEY)
  localStorage.removeItem('gym_owner_name')
  localStorage.removeItem('gym_owner')
  ctx.seenOwner = null // a guest's tab now: it joins what other signed-out tabs save (as setUser)
  ctx.handedOver = false
  // Signed out, this device is nobody's.
  persist(ctx, freshState(), false)
  setSync(ctx, { offline: false, auth: false, lastError: null, pending: false, lastSynced: 0 })
  // On a phone the file is wiped with it, now rather than after the usual wait: a start in
  // between would open in local mode on the signed-out account's data, since that boot takes
  // the file whenever storage holds nothing. With no room to write the empty one, the file goes.
  const wiped = MOBILE ? saveNow(ctx).then(saved => (saved ? undefined : nativeDrop())) : null
  // The account's photos and videos go with its copy (a shared device keeps nothing of it),
  // except the ones a stash still refers to — whatever was pending is in a stash by now
  // (signOut refuses otherwise) and comes back with it. A file picked from here on is kept.
  // After the state file, which is the one write a sign-out must not be kept waiting for. Also
  // when the copy refers to no media any more: a photo removed in the last hour, or one whose
  // exercise was deleted, is still in the store until the local clean-up's grace has passed,
  // and on a shared device it must not outlast the sign-out. The app's sync opens the store at
  // start (lib/media-sync.ts), so there this always runs; only a store nothing has opened is
  // left alone, since nothing can have been put into it.
  if (hadMedia || mediaStoreInUse()) {
    const since = Date.now()
    Promise.resolve(wiped)
      .then(() => readStashes(ctx))
      .then(all =>
        mediaStore.retainOnly(new Set(Object.values(all).flatMap(e => [...keptHashes(e?.state)])), {
          keepPutAfter: since
        })
      )
      .catch(() => {})
  }
  return wiped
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
   device (stashOwed) and comes back when it next reaches this server as this account. If
   even that cannot be written, nothing is wiped ({ owed, count, stashed: false }).
   Otherwise { owed: false } or { owed: true, count, stashed: true }, signed out. A workout
   running here is kept aside either way (stashActive), and the rest and hold timers stop. */
export async function signOut(ctx: Ctx, { force = false } = {}) {
  const sure = await settle(ctx)
  const left = ctx.get().unsyncedChanges()
  if (left.owed && !force) return owedResult(left)
  await stopTimers()
  if (!(await keepWhatIsNeeded(ctx, left.owed, sure))) return owedResult(left, { stashed: false })
  // The device is signed out either way. A request that did not get through leaves the cookie
  // behind, still valid, so the logout is owed until the server answers it (see boot).
  await dropPush() // while the session can still tell the server which row is this browser's
  try {
    await askLogout()
  } catch {
    if (!MOBILE) logoutOwed(true)
  }
  await clearLocalSession(ctx)
  return left.owed ? owedResult(left, { stashed: true }) : { owed: false }
}

// Unpairs the phone the way signOut does: never with changes the server has not seen, unless
// `force` keeps them aside first. Same result as signOut; the phone stays paired when that
// comes back owed and not stashed. The connect screen comes next.
export async function disconnectServer(ctx: Ctx, opts?: { force?: boolean }) {
  const r = await ctx.get().signOut(opts)
  if (r.owed && !r.stashed) return r
  await forgetRemote()
  setPairedBase(ctx, null)
  setSync(ctx, { server: null })
  ctx.get().setGuest(true)
  // The connect screen again, but not the first-start permission steps after it.
  ctx.set({ ready: true, needsMobileOnboarding: true, onboardingAgain: true })
  return r
}

// "Sign out everywhere": the server bumps this profile's session version, which kills every
// session it has on any device — this browser included, so the app has to end up exactly
// where a normal signOut leaves it, under the same rule about changes still owed. Unlike
// signOut the request is NOT swallowed: if it fails the sessions elsewhere are all still
// valid, and wiping this device's copy of the data would sign the user out of the one place
// the bump didn't reach. Caller reports the error.
export async function signOutAll(ctx: Ctx, { force = false } = {}) {
  const sure = await settle(ctx)
  const left = ctx.get().unsyncedChanges()
  if (left.owed && !force) return owedResult(left)
  await stopTimers()
  await trpcClient.auth.logoutAll.mutate(undefined, ALONE)
  await dropPush() // the server dropped every row of the account; this ends the browser's side
  if (!(await keepWhatIsNeeded(ctx, left.owed, sure))) return owedResult(left, { stashed: false })
  await clearLocalSession(ctx)
  return left.owed ? owedResult(left, { stashed: true }) : { owed: false }
}
