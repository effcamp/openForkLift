import { type State } from '@forklift/core/model'
import { emptyProfile, type Defaults } from '@forklift/core/synced'
import { type Doc } from './types.ts'

/** A copy read loosely, as storage, a backup or the server hands it over: the store's shape once DEF is under it. */
export function asState(d: Doc | Record<string, unknown>): State {
  return d as State
}

/** What every loaded copy starts from: a saved copy goes over it (Object.assign). Each list and map, and each setting with
    its default, is declared in core's synced.ts. */
export const DEF = emptyProfile() as State & Defaults

export function clone<T>(o: T): T {
  return JSON.parse(JSON.stringify(o)) as T
}

// A copy started from nothing on this device.
export function freshState(): State {
  return asState(clone(DEF))
}

// Whether a copy holds anything of its own worth keeping over another: workouts, routines,
// weigh-ins and custom exercises. A custom exercise is all a new guest may have made — with its
// photo or video, which the server counts as unreferenced until the state that names it lands —
// so a profile created from such a copy takes it at once, like one holding a workout.
export function hasData(st: Partial<State>): boolean {
  return !!(
    (st.workouts || []).length ||
    (st.routines || []).length ||
    (st.bodyweight || []).length ||
    (st.customEx || []).length ||
    ((st.measurements as unknown[] | undefined) || []).length ||
    Object.values(st.exAliases || {}).some(v => Array.isArray(v) && v.length)
  )
}
