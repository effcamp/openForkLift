// The sets still to do, after a set of the running session changed: back-off sets follow the top
// set's weight, and a set that felt harder than the exercise's RPE target makes the ones after it
// lighter (core/effort-target.ts). Called inside a store update, on the entry in its own unit.
import { barFloor } from '@forklift/core/history'
import { dropGrid } from '@forklift/core/plates'
import { exView } from '@forklift/core/ex-unit'
import { easeToRpe, followTopSet } from '@forklift/core/effort-target'
import { isWarmupRow } from '@forklift/core/workout-model'
import type { Entry, State } from '@forklift/core/model'

const WATCHED = ['w', 'r', 'rpe', 'rir']

/** `i` is the changed set and `field` what changed; without them everything is worked out again. */
export function followSet(S: State, e: Entry, i?: number, field?: string): void {
  if (!e?.sets || (field != null && !WATCHED.includes(field))) return
  const cfg = { ...e.target, id: e.id }
  if (!cfg.backoffSets && cfg.rpeTarget == null) return
  const V = exView(S, e.id)
  const grid = dropGrid(V, cfg)
  const floor = barFloor(V, e.id)
  if (field === 'w' && i === e.sets.findIndex(r => !isWarmupRow(r))) e.sets = followTopSet(e.sets, cfg, grid, floor)
  e.sets = easeToRpe(e.sets, cfg, grid, floor)
}
