// The sets still to do, after a set of the running session changed: back-off sets follow the top
// set's weight, and a set that felt harder than the exercise's RPE target makes the ones after it
// lighter (core/effort-target.ts). Called inside a store update, on the entry in its own unit.
import { barFloor, EFFORT, effortOf } from '@forklift/core/history'
import { dropGrid } from '@forklift/core/plates'
import { exView, inEntryUnit } from '@forklift/core/ex-unit'
import { easeToRpe, followTopSet } from '@forklift/core/effort-target'
import { isSideSet, isWarmupRow, setSideField } from '@forklift/core/workout-model'
import type { Entry, State } from '@forklift/core/model'
import { toScale } from './effort.ts'
import type { SetRef } from './rest-effort.ts'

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

/** The effort of a set, given in RIR and kept on the profile's scale; null takes it away. A per-side set gets it on both sides. */
export function rateSet(S: State, { idx, i }: SetRef, rir: number | null): void {
  const kind = effortOf(S)
  const sets = S.active?.entries[idx]?.sets
  const row = sets?.[i]
  if (kind === 'none' || !sets || !row) return
  const { f } = EFFORT[kind]
  const v = toScale(kind, rir)
  if (isSideSet(row)) sets[i] = setSideField(setSideField(row, 'L', f, v), 'R', f, v)
  else {
    const { rir: _rir, rpe: _rpe, ...rest } = row
    sets[i] = v == null ? rest : { ...rest, [f]: v }
  }
  inEntryUnit(S, idx, e => followSet(S, e, i, f))
}
