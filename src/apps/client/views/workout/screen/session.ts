// What the parts of the workout screen share about the open workout, worked out once per render.
import { hasOpenSets } from '@forklift/core/cut-sets'
import { supersetUnits, unitOf } from '@forklift/core/history'
import type { SetRow } from '@forklift/core/model'
import { isPaused } from '@forklift/core/workout-pause'
import { workoutControls } from '../../../lib/workout-controls.ts'
import type { Active, Live, LiveEntry } from '../types.ts'

export interface Session {
  S: Live
  A: Active
  /** A saved workout being edited. */
  editing: boolean
  paused: boolean
  /** Entry indexes, one list per exercise or superset. */
  units: number[][]
  /** A key per unit that survives a move. */
  unitKeys: string[]
  /** The current exercise, and the unit it is in. */
  cur: number
  unit: readonly number[]
  wc: ReturnType<typeof workoutControls>
}

// A key per unit that survives a move (the list's reorder measures rows by it): its exercises'
// ids, and a count when the same ones come twice.
function keysOf(entries: LiveEntry[], units: number[][]) {
  const seen = new Map()
  return units.map(u => {
    const k = u.map((i: number) => entries[i]!.occurrenceId || entries[i]!.id).join('+')
    const n = (seen.get(k) || 0) + 1
    seen.set(k, n)
    return n > 1 ? k + '#' + n : k
  })
}

export function sessionOf(S: Live): Session {
  const A = S.active
  const units = supersetUnits(A.entries)
  const cur = Number.isInteger(A.cur) ? Math.min(Math.max(A.cur, 0), Math.max(0, A.entries.length - 1)) : 0
  return {
    S,
    A,
    editing: !!A.editingWorkoutId,
    paused: isPaused(A),
    units,
    unitKeys: keysOf(A.entries, units),
    cur,
    unit: A.entries.length ? unitOf(units, cur) : [],
    wc: workoutControls(S)
  }
}

/** Nothing left to do in it; a warm-up passed over is not left (core/cut-sets.ts). */
export const allDone = (e: LiveEntry) => e.sets.length > 0 && !hasOpenSets(e)
export const doneSets = (e: LiveEntry) => e.sets.filter((s: SetRow) => s.done).length
