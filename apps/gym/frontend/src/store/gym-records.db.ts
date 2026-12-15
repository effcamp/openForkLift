/* TRIAL (#102): the gym records' hooks (store/gym-records.ts) over TanStack DB collections instead
   of Query, built with VITE_DATA_LAYER=db. Same exports, same rule: the profile store holds the
   truth and the collections follow it.

   - One collection a list, one row a record: { id, i, item }. `i` is its place in the list, which
     a collection does not keep. The record sits inside `item` because a live query's rows are
     copies with fields of DB's own on them ($origin, $hasPendingWrites, ...), which must not end
     up in a saved profile, and because what reads a record by identity would see a new one.
   - update() copies the whole list it touches, so every record of it is a new object after an
     edit. Each is compared with the row it had, and only those that differ are written. */
import { createCollection, deepEquals, useLiveQuery, type Collection } from '@tanstack/react-db'
import { listIds } from '../lib/profile-records.ts'
import { useStore } from './useStore.ts'
import type { MeasurementEntry } from '../lib/measurements.ts'
import type { Routine, State, Weighin, Workout } from '../types/model.ts'

export interface GymRecords {
  workouts: Workout[]
  routines: Routine[]
  weighIns: Weighin[]
  measurements: MeasurementEntry[]
}
export type GymCollection = keyof GymRecords
interface Row<T> {
  id: string
  i: number
  item: T
}

const FIELD = {
  workouts: 'workouts',
  routines: 'routines',
  weighIns: 'bodyweight',
  measurements: 'measurements'
} as const
const NONE: never[] = []

function mirror<C extends GymCollection>(c: C): Collection<Row<GymRecords[C][number]>, string> {
  type R = Row<GymRecords[C][number]>
  const read = (S: State) => (S[FIELD[c]] ?? NONE) as GymRecords[C][number][]
  const rows = new Map<string, R>()
  return createCollection<R, string>({
    id: 'gym-' + c,
    getKey: r => r.id,
    startSync: true,
    gcTime: 0, // never collected
    sync: {
      rowUpdateMode: 'full',
      sync: ({ begin, write, commit, markReady }) => {
        const take = (list: GymRecords[C][number][]) => {
          const ids = listIds(list)
          const left = new Set(rows.keys())
          begin()
          list.forEach((item, i) => {
            const id = ids[i]!
            const was = rows.get(id)
            left.delete(id)
            if (was && was.i === i && (was.item === item || deepEquals(was.item, item))) return
            const row: R = { id, i, item }
            rows.set(id, row)
            write({ type: was ? 'update' : 'insert', value: row })
          })
          for (const id of left) {
            write({ type: 'delete', key: id })
            rows.delete(id)
          }
          commit()
        }
        take(read(useStore.getState().S))
        markReady()
        return useStore.subscribe((now, was) => {
          const list = read(now.S)
          if (list !== read(was.S)) take(list)
        })
      }
    }
  })
}

// Made as this module loads, before any screen subscribes to the store.
export const gymCollections = {
  workouts: mirror('workouts'),
  routines: mirror('routines'),
  weighIns: mirror('weighIns'),
  measurements: mirror('measurements')
}

// The records of a live query's answer, the same list for the same answer.
const lists = new WeakMap<object, unknown[]>()
function useList<C extends GymCollection>(c: C): GymRecords[C] {
  const { data } = useLiveQuery({
    queryKey: ['gym', c],
    query: q => q.from({ r: gymCollections[c] as Collection<Row<unknown>, string> }).orderBy(({ r }) => r.i)
  })
  let list = lists.get(data)
  if (!list) lists.set(data, (list = data.map(r => r.item)))
  return list as GymRecords[C]
}

export const useWorkouts = () => useList('workouts')
export const useRoutines = () => useList('routines')
export const useWeighIns = () => useList('weighIns')
export const useMeasurements = () => useList('measurements')

export function editGymRecords(edit: (S: State) => void): void {
  useStore.getState().update(edit)
}
