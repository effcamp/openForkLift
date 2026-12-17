import { barFloor, liveReramp, modeOf } from '@forklift/core/history'
import { dropGrid } from '@forklift/core/plates'
import { isAssisted } from '@forklift/core/exercises'
import { exView } from '@forklift/core/ex-unit'
import { isWarmupRow } from '@forklift/core/workout-model'
import type { Entry, State } from '@forklift/core/model'

// The open warm-ups follow the first work set when its weight changes mid-workout (#156,
// core/history.ts liveReramp): 100 → 110 and the rungs not done yet move with it, on this gym's
// plates. A rung you typed yourself or already did stays. `e` is the entry in its own unit.
export function rerampOpen(s: State, e: Entry, i: number) {
  if (!e?.sets || isWarmupRow(e.sets[i]) || e.sets.findIndex(x => !isWarmupRow(x)) !== i) return
  const cfg = { ...e.target, id: e.id }
  if (modeOf(cfg) !== 'reps') return
  const V = exView(s, e.id)
  e.sets = liveReramp(e.sets, dropGrid(V, cfg), barFloor(V, e.id), isAssisted(cfg))
}
