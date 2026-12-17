// Putting a prescription on a session's rows.

import { rerampWarmups } from '../history.ts'
import { isWarmupRow, isSideSet, syncSideAggregate, makeSideSet } from '../workout-model.ts'
import type { SetRow } from '../model.ts'
import type { Maybe, Prescription } from './types.ts'

type Aims = Partial<Prescription>
type SideSet = SetRow & { sides: { L: SetRow; R: SetRow } }

// Never rewrite a logged set (a ticked warm-up falling through here would be the data-loss
// the cascade fix removed, two files over). The prescription speaks to the work rows; an
// open warm-up only follows the reps or the hold it settled on, because insertWarmupRow
// copied those from the work row before the policy had spoken. Its weight is re-ramped last.
function prescribedRow(s: SetRow, p: Aims): SetRow {
  if (s.done) return s
  if (isWarmupRow(s)) {
    if (p.reps != null && s.r != null) return { ...s, r: p.reps }
    if (p.sec != null && s.sec != null) return { ...s, sec: p.sec }
    return s
  }
  const weight = p.weight != null ? { w: p.weight } : {}
  if (isSideSet(s)) return openSides(s, { ...weight, ...(p.reps != null ? { r: p.reps / 2 } : {}) })
  return { ...s, ...weight, ...(p.reps != null ? { r: p.reps } : {}), ...(p.sec != null ? { sec: p.sec } : {}) }
}

/** A per-side row with `patch` on each side that is not logged yet. */
function openSides(s: SideSet, patch: { w?: number; r?: number }): SetRow {
  const { L, R } = s.sides
  return syncSideAggregate({ ...s, sides: { L: L.done ? L : { ...L, ...patch }, R: R.done ? R : { ...R, ...patch } } })
}

// A policy that decided on a set count gets to grow the list: bodyweight progression adds
// a set where a barbell would have added a plate. Only ever upwards, and only by copying a
// row that is already there: a session in progress must not lose a set it has logged.
function grow(rows: SetRow[], p: Aims): SetRow[] {
  const work = rows.filter(s => !isWarmupRow(s))
  // An all-warm-up entry has no work row to seed growth from: growing warm-up copies
  // would invent work. Leave the entry untouched.
  const seed = work.at(-1)
  if (p.sets == null || !seed) return rows
  // A freshly appended row hasn't been performed, so it never inherits a seed's already-
  // logged drops/clusters: that would invent extra work the row never actually did. Its
  // `type` is kept: that's the exercise's plan (every set is a drop-set/rest-pause), not
  // something this particular row logged.
  const { drops: _drops, clusters: _clusters, ...plainSeed } = seed
  const added = Array.from({ length: Math.max(0, Math.ceil(p.sets - work.length)) }, () =>
    isSideSet(seed) ? makeSideSet({ w: p.weight ?? seed.w, r: p.reps ?? seed.r }) : { ...plainSeed, done: false }
  )
  return [...rows, ...added]
}

// Triple progression's per-set aims, one per open work row in order (the grown rows
// included). A logged row keeps what it logged.
function aimEachSet(rows: SetRow[], rowReps: readonly number[]): SetRow[] {
  let k = -1
  return rows.map(row => {
    if (isWarmupRow(row)) return row
    k++
    const r = rowReps[k]
    if (row.done || r == null || !(r > 0)) return row
    return isSideSet(row) ? openSides(row, { r: r / 2 }) : { ...row, r }
  })
}

/**
 * Apply a prescription to freshly built sets. Only the fields the policy actually decided
 * are touched, and only on sets that have not been logged yet. `floor` is the lift's bar
 * (history.ts barFloor), which the re-ramped warm-ups never go under. `assisted` (exercises.ts
 * isAssisted): an assistance machine, whose warm-ups ramp down from more help instead.
 */
export function applyPrescription(
  sets: SetRow[],
  p: Maybe<Aims>,
  /** The warm-up ramp's step: a load step, or the dumbbells owned (rerampWarmups). */
  step: Parameters<typeof rerampWarmups>[1] = 2.5,
  floor: number = 0,
  assisted: boolean = false
): SetRow[] {
  // A first session has nothing to prescribe from, except a rule that starts at aims of its own.
  if (!p || p.kind === 'off' || (p.kind === 'first' && !p.rowReps)) return sets
  const grown = grow(
    sets.map(s => prescribedRow(s, p)),
    p
  )
  const rows = Array.isArray(p.rowReps) ? aimEachSet(grown, p.rowReps) : grown
  // Last, because the work rows now carry their final weight: the warm-up block ramps toward
  // what you are actually about to lift, not toward what you lifted last time.
  return rerampWarmups(rows, step, floor, assisted)
}
