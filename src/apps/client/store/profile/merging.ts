import { type Ctx } from './context.ts'
import { DEF, asState, clone } from './defaults.ts'
import { persist } from './saving.ts'
import { type State, type Workout } from '@forklift/core/model'
import { refillIfComplete } from '@forklift/core/rotation'
import { highestStamp, inUnitOf, mergeStates, type Doc } from '@forklift/core/sync-merge'

// Both copies changed: keep both sides' entries and let the newer copy decide the rest
// (core/sync-merge.ts). The merged copy is stamped: it is a real change this device now holds,
// and how it differs from the server's records is what waits then (records.ts standOn).
export function mergeInto(ctx: Ctx, local: State, remote: Doc) {
  const merged = asState(Object.assign(clone(DEF), mergeStates<Doc>(local, remote)))
  merged.active = carryActive(local, merged)
  // A pass of this app's rotation that the merge left complete (each copy finished a session of
  // it, or one copy's refill lost to the other's older queue) starts its next pass here, as the
  // finish that completed it would have (core/rotation.ts).
  if (refillIfComplete(merged))
    merged.edited = { ...(merged.edited || {}), queue: Math.max(Date.now(), highestStamp(merged) + 1) }
  persist(ctx, merged, false, true, false)
}

/** `S` in the unit of `lead`: converted, or only relabelled when the last switch of the two kept the numbers. */
export function inUnitWith(S: State, lead: State): State {
  const last = (S.unitSet?.at || 0) > (lead.unitSet?.at || 0) ? S : lead
  return inUnitOf(S, { unit: lead.unit, unitSet: last.unitSet })
}

// The workout running on this device, carried from its copy into the one replacing it — in that
// copy's unit: a merge or a pull can bring the other device's switch to lb along, and a session
// left in kg would then log kg numbers under an lb label. A switch that only changed the label
// (`unitSet.convert === false`) relabels the session as it relabels the history (inUnitOf).
export function carryActive(
  from: Partial<State> | Doc | null | undefined,
  to: Partial<State> | Doc | null | undefined
): Workout | null {
  const a = from?.active || null
  const fu = from?.unit || 'kg',
    tu = to?.unit || 'kg'
  if (!a || fu === tu) return a as Workout | null
  // With the exercises' own units, which convert exactly (core/units.ts).
  return inUnitOf({ unit: fu, active: a, exUnit: from?.exUnit }, to).active as Workout | null
}

// Take the server's copy as this device's own, timestamp and all (see persist).
export function adopt(ctx: Ctx, next: State) {
  persist(ctx, next, false, false)
}
