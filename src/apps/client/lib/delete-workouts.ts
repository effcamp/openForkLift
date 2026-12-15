// "Delete workouts only" (Settings → Data, gm-journal): the training log goes, everything else stays.
// Reset everything wipes the profile; this takes S.workouts alone (optionally only those before a
// day) and leaves the routines, the plan, the settings, the gyms, body weight, measurements, the
// activities (runs, rides, sport: S.activities), recovery sessions, day notes and the progress
// photos filed under a day as they are. The next weights (exWeights) stay too: they are where
// your routines stand, not a record of the past.
//
// It is an ordinary change through the store, so stampDeletions (core/sync-merge.ts) records every
// workout it removed and the other devices drop them on their next sync; the Undo puts the very same
// records back, which stamps them as added back.
// The same key core/sync-merge.ts names a workout by.
import type { Workout } from '@forklift/core/model'

const workoutKey = (w: Partial<Workout>): string => w.id ?? `${String(w.d)}|${String(w.start)}`

const ISO = /^\d{4}-\d{2}-\d{2}$/
const byDay = (a: Workout, b: Workout): number =>
  a.d < b.d ? -1 : a.d > b.d ? 1 : (Number(a.start) || 0) - (Number(b.start) || 0)

/** The workouts that would go, oldest first. `before`: only days before it (an ISO date). */
export interface DeleteOptions {
  before?: string | null
}
type WithWorkouts = { workouts?: (Workout | null)[] | null } | null | undefined

export function workoutsToDelete(S: WithWorkouts, { before = null }: DeleteOptions = {}): Workout[] {
  const cut = before && ISO.test(before) ? before : null
  return (Array.isArray(S?.workouts) ? S.workouts : [])
    .filter((w): w is Workout => !!w && (!cut || w.d < cut))
    .slice()
    .sort(byDay)
}

/** Takes them out of `state` (made for useStore's update). Returns the removed records. */
export function deleteWorkoutsOnly(
  state: { workouts?: (Workout | null)[] | null },
  opts: DeleteOptions = {}
): Workout[] {
  const going = workoutsToDelete(state, opts)
  if (!going.length) return []
  const gone = new Set(going)
  state.workouts = (state.workouts ?? []).filter(w => !w || !gone.has(w))
  return going.map(w => JSON.parse(JSON.stringify(w)) as Workout)
}

/** The Undo: puts `removed` back where they belong in the log (any already there are left alone). */
export function restoreWorkouts(
  state: { workouts?: (Workout | null)[] | null },
  removed: (Workout | null)[] = []
): number {
  const have = new Set((state.workouts ?? []).map(w => workoutKey(w ?? {})))
  const back = removed.filter((w): w is Workout => !!w && !have.has(workoutKey(w)))
  if (!back.length) return 0
  // Nothing in the log is null by the time anyone deletes (saved-data drops them on load).
  state.workouts = [...(state.workouts ?? []), ...back].sort(byDay as (a: Workout | null, b: Workout | null) => number)
  return back.length
}
