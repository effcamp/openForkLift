import { pendingRefCount } from '../../lib/media-owed.ts'
import { countPending } from '../../lib/record-sync.ts'
import { type Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { loadRecs, recsOf } from './records.ts'
import { type Recs } from './types.ts'

// A copy that never synced records here owes whatever it holds.
export function recsSynced(r: Recs) {
  return !!(r.cursor || Object.keys(r.known).length)
}

/** Whether this copy differs from what its account and this device last agreed on, also once the session of that
    account has ended. */
export function localChanged(ctx: Ctx) {
  const uid = ctx.get().user?.id ?? ctx.device.owner
  if (!uid) return false
  const r = recsOf(ctx, uid)
  return r && recsSynced(r) ? countPending(ctx.get().S, r.known, r.edits) > 0 : hasData(ctx.get().S)
}

// Whether anything here is still on its way to the server: a push that failed, one waiting in
// the debounce or in flight, a change made while boot was pulling, or a copy changed since.
export function owesOwn(ctx: Ctx) {
  return ctx.pushPending || ctx.pushTm !== null || !!ctx.pushing || !!ctx.recs?.inflight || localChanged(ctx)
}

// A sign-in whose question is still open (adoptHold, e.g. its GET failed) holds a copy that has
// reached no server yet: with any data in it, it is owed, so a sign-out asks and keeps it aside
// instead of wiping the guest's history and what was logged during the hold.
export function owes(ctx: Ctx) {
  return owesOwn(ctx) || (ctx.adoptHold && hasData(ctx.get().S))
}

// What this device holds that the server has not seen: `owed` when anything would be lost by
// wiping the copy now, `count` how many workouts, weigh-ins, routines and custom exercises
// differ from the last copy the two agreed on (plus one for settings and the plan) — null
// when the device has no record of that copy (it last agreed with the server under an older
// version), and then only `owed` is known.
//
// `media` counts the custom exercises whose photo or video the server has not confirmed
// (lib/media-owed.ts); present only when there are any, and they are owed on their own.
export function unsyncedChanges(ctx: Ctx) {
  if (!ctx.get().user) return { owed: false, count: 0 }
  const media = pendingRefCount(ctx.get().S)
  const withMedia = media ? { media } : {}
  const r = loadRecs(ctx)
  // Never synced as records here: owed or not, but how many is not known.
  if (!recsSynced(r)) {
    const owed = owes(ctx)
    return { owed: owed || media > 0, count: owed ? null : 0, ...withMedia }
  }
  const count = countPending(ctx.get().S, r.known, r.edits)
  return { owed: count > 0 || media > 0, count, ...withMedia }
}
