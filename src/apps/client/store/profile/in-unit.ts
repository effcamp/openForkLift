// One copy in the unit of another.
import { type State, type Workout } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/units'
import { type Doc } from './types.ts'

/** `S` in the unit of `lead`: converted, or only relabelled when the last switch of the two kept the numbers. */
export function inUnitWith(S: State, lead: State): State {
  const last = (S.unitSet?.at || 0) > (lead.unitSet?.at || 0) ? S : lead
  return inUnitOf(S, { unit: lead.unit, unitSet: last.unitSet })
}

/** A copy that goes in the place of the one here (`S`), in its unit: a backup or a reset switches nothing. */
export function inPlaceOf(S: State, copy: State): State {
  const next: State = { ...inUnitOf(copy, { unit: S.unit }), unit: S.unit }
  // What an earlier version of the app noted of its own edits, deletions and resets says nothing here.
  delete next.unitSet
  delete next.edited
  delete next.undone
  delete next.deleted
  delete next.resetAt
  delete next.resetIds
  return Object.assign(next, S.unitSet && { unitSet: S.unitSet }, S.deleted && { deleted: S.deleted })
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
