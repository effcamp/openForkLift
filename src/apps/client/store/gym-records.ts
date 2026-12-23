/* The gym records (workouts, routines, weigh-ins, measurements) as TanStack Query queries. This
   device holds the truth, not the server: the records live in the profile store (useStore.ts),
   which saves every change on the device first and hands it to the per-record sync
   (lib/edit-list.ts), connected or not. Query sits in front of that store and keeps no copy of
   its own:

   - A query's data is the store's own list, the same object, put into the cache the moment the
     store changes, whoever changed it (an edit here, a pull, a restored backup).
     There is nothing to fetch, so a query is never loading, stale or in error.
   - An edit (editGymRecords) goes through the store's update(), and is done when it returns. It is
     not a Query mutation: those run later and can wait for a connection, while an undo, a toast
     and a half-typed field all read what they just changed, and a set logged without a network is
     saved like any other. What waits for the server is the sync's to keep (its `known` and
     `inflight`); a second queue here would send a change twice.

   Screens use the hooks and nothing below them: what keeps the records can then change (a TanStack
   DB collection, say) without touching a screen. The workout being logged (S.active) is not a
   record until it is finished; it stays in the store. */
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useStore } from './useStore.ts'
import { queryClient } from '../lib/query.ts'
import type { MeasurementEntry } from '@forklift/core/measurements'
import type { Routine, State, Weighin, Workout } from '@forklift/core/model'

export interface GymRecords {
  /** Finished workouts with their sets, oldest first: the history. */
  workouts: Workout[]
  routines: Routine[]
  weighIns: Weighin[]
  measurements: MeasurementEntry[]
}
export type GymCollection = keyof GymRecords

// Where the profile keeps each list.
const FIELD = {
  workouts: 'workouts',
  routines: 'routines',
  weighIns: 'bodyweight',
  measurements: 'measurements'
} as const
const COLLECTIONS = Object.keys(FIELD) as GymCollection[]
// One empty list for a profile without one, so what reads it by identity sees no change.
const NONE: never[] = []
const read = <C extends GymCollection>(S: State, c: C): GymRecords[C] => (S[FIELD[c]] ?? NONE) as GymRecords[C]

const current = <C extends GymCollection>(c: C): GymRecords[C] => read(useStore.getState().S, c)

/** The query keys. Everything under 'gym' mirrors this device's store, so nothing invalidates it. */
export const gymKeys = {
  all: ['gym'] as const,
  list: <C extends GymCollection>(c: C) => ['gym', c] as const
}

// For every 'gym' key, so that writes to the cache follow them too, whether or not a screen is up.
queryClient.setQueryDefaults(gymKeys.all, {
  staleTime: Infinity,
  gcTime: Infinity,
  networkMode: 'always',
  retry: false,
  // The lists are compared by identity. Comparing them deeply would walk the whole history on
  // every change, and hand out objects that are not the store's.
  structuralSharing: false
})

/** A list of records as query options, for useQuery or the query client. */
export const gymQuery = <C extends GymCollection>(c: C) =>
  queryOptions({
    queryKey: gymKeys.list(c),
    queryFn: () => current(c),
    // On the first render, and after someone empties the cache: the store always has the answer.
    initialData: () => current(c)
  })

// Subscribed as this module loads, before any screen subscribes to the store: a screen that reads
// both never draws one ahead of the other.
useStore.subscribe((now, was) => {
  if (now.S === was.S) return
  for (const c of COLLECTIONS) {
    const list = read(now.S, c)
    if (list !== read(was.S, c)) queryClient.setQueryData(gymKeys.list(c), list)
  }
})

// Never undefined (initialData above), which the types can't tell for a list picked by name.
const useList = <C extends GymCollection>(c: C): GymRecords[C] => useQuery(gymQuery(c), queryClient).data ?? current(c)

/** The finished workouts and their sets, oldest first. */
export const useWorkouts = () => useList('workouts')
export const useRoutines = () => useList('routines')
export const useWeighIns = () => useList('weighIns')
export const useMeasurements = () => useList('measurements')

/** Makes an edit of the records: `edit` changes the profile's draft (useStore update()). Saved on
    this device when it returns, connected or not, and on its way to the server after. An edit that
    throws changes nothing. */
export function editGymRecords(edit: (S: State) => void): void {
  useStore.getState().update(edit)
}

/** The same, and whether it is saved: false when there was no room for it, or when the edit could not be made (it threw), which
    then changed nothing. Without room it is only in memory, and is tried again with the next change; every screen says so as
    well (SyncBanner.tsx). For a screen that has to tell. */
export async function saveGymRecords(edit: (S: State) => void): Promise<boolean> {
  try {
    editGymRecords(edit)
  } catch {
    return false
  }
  return useStore.getState().saveNow()
}
