import { useFoodWaiting } from '../../lib/food-waiting.ts'
import { pendingRefCount } from '../../lib/media-owed.ts'
import { type Ctx } from './context.ts'
import { isWorthKeeping } from './adding.ts'
import { loadRecs, neverSynced, recsOf } from './records.ts'
import { countWaiting } from '../../lib/edit-list.ts'

/** Whether anything edited here waits for the server, also once the session of its account has ended. A copy that never
    synced owes whatever it holds. */
export function localChanged(ctx: Ctx) {
  const uid = ctx.get().user?.id ?? ctx.device.owner
  if (!uid) return false
  const r = recsOf(ctx, uid)
  return r ? countWaiting(r) > 0 : isWorthKeeping(ctx.get().S)
}

// Whether anything here is still on its way to the server: what waits, sent or not, or a reset the server has not heard of.
export function owesOwn(ctx: Ctx) {
  return ctx.pushPending || ctx.pushTm !== null || ctx.forceNext || localChanged(ctx)
}

// A sign-in whose question is still open (adoptHold, e.g. its GET failed) holds a copy that has
// reached no server yet: with any data in it, it is owed, so a sign-out asks and keeps it aside
// instead of wiping the guest's history and what was logged during the hold.
export function owes(ctx: Ctx) {
  return owesOwn(ctx) || (ctx.adoptHold && isWorthKeeping(ctx.get().S))
}

// What this device holds that the server has not seen: `owed` when anything would be lost by
// wiping the copy now, `count` how many records wait — null when this copy never
// synced, and then only `owed` is known.
//
// `media` counts the custom exercises whose photo or video the server has not confirmed
// (lib/media-owed.ts); present only when there are any, and they are owed on their own. `food` the same: what of it
// waits to be sent (lib/food-waiting.ts).
export function unsyncedChanges(ctx: Ctx) {
  if (!ctx.get().user) return { owed: false, count: 0 }
  const media = pendingRefCount(ctx.get().S)
  const food = useFoodWaiting.getState().count
  const beside = { ...(media ? { media } : {}), ...(food ? { food } : {}) }
  const r = loadRecs(ctx)
  // Never synced as records here: owed or not, but how many is not known.
  if (neverSynced(r)) {
    const owed = owes(ctx)
    return { owed: owed || media + food > 0, count: owed ? null : 0, ...beside }
  }
  const count = countWaiting(r)
  return { owed: count + media + food > 0, count, ...beside }
}
