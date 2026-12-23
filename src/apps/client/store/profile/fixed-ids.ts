// A copy that a version up to v0.71 left, with its weigh-ins and measurements by the ids that never change
// (core/reading-ids.ts), and the lists of the sync by the same. There a day was one record, named by its day and last edit. The
// server made the same of its own (packages/db/weigh-in-ids.ts) and tells all of it anew, so each device comes to it
// without asking. Whether a copy is one of before it says itself: a reading has its day, and a record's name has none.
import { keyOf, type Times } from '../../lib/edit-list.ts'
import { asState } from './defaults.ts'
import { type Doc, type Recs } from './types.ts'
import { type State } from '@forklift/core/model'
import { fixReadings, isFixed, isOldName, measurementsWithIds, oldNames, type Fixed } from '@forklift/core/reading-ids'
import { dailyModeOf, daysFrom } from '@forklift/core/weigh-ins'

const listIn = (S: Doc, field: string) => (Array.isArray(S[field]) ? (S[field] as unknown[]) : [])
const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)

function fixedIn(S: Doc): Fixed {
  const days = listIn(S, 'bodyweight')
  const names = oldNames(days)
  return fixReadings(
    days.map((day, i) => ({ name: names[i] ?? '', day })),
    dailyModeOf(S)
  )
}

/** The copy by its fixed ids; the very same one when it has them. A reading that was deleted from a day that has others
    goes to the list of those (S.weighInsGone). `was`: the copy as it was saved, where something in it was mended since. */
export function inFixedIds(S: State, was: Doc = S): State {
  const measurements = measurementsWithIds(listIn(S, 'measurements'))
  const out = measurements === S.measurements || !S.measurements ? S : asState({ ...S, measurements })
  if (listIn(was, 'bodyweight').every(isFixed)) return out
  const { readings } = fixedIn(S)
  const live = new Set(readings.map(r => r.id))
  const gone = listIn(was, 'bodyweight').flatMap(day =>
    isMap(day) && isMap(day.gone)
      ? Object.entries(day.gone).map(([rid, when]) => [`${String(day.d)}.${rid}`, { _ts: Number(when) || 0 }] as const)
      : []
  )
  const removed = Object.fromEntries(gone.filter(([id]) => !live.has(id)))
  return asState({
    ...out,
    bodyweight: daysFrom(readings, dailyModeOf(S)),
    ...(gone.length ? { weighInsGone: { ...removed, ...out.weighInsGone } } : {})
  })
}

const DAY = 'weigh_in:'
const isOldKey = (key: string) => key.startsWith(DAY) && isOldName(key.slice(DAY.length))
/** A reading, or a measurement, has no place of its own any more: it goes by its day. */
const unplaced = <T extends Times>({ ord: _, movedAt: __, ...t }: T) => t

/** The lists of the sync by the same ids: each reading has the times of its day. `S`: the copy they go with, as it was
    saved. */
export function listsInFixedIds(r: Recs, S: Doc): Recs {
  const { readings, gone } = fixedIn(S)
  const fixed = <T extends Times>(map: Record<string, T>): Record<string, T> => {
    const next: Record<string, T> = {}
    for (const { id, from } of readings)
      if (map[DAY + from]) next[keyOf('weigh_in', id)] = unplaced(map[DAY + from] as T) as T
    for (const { id, from } of gone)
      if (map[DAY + from]) next[keyOf('weigh_in', id)] = { ...(unplaced(map[DAY + from] as T) as T), deleted: true }
    for (const [key, t] of Object.entries(map))
      if (!isOldKey(key)) next[key] = key.startsWith('measurement:') ? (unplaced(t) as T) : t
    return next
  }
  return { ...r, confirmed: fixed(r.confirmed), pending: fixed(r.pending) }
}

/** Whether a day of weigh-ins was deleted here that the server may still have: what was in it, by the ids of now, only the
    server knows. */
export function deletedDays(pending: Recs['pending'], S: Doc): boolean {
  const here = new Set(listIn(S, 'bodyweight').map(day => (isMap(day) ? day.d : null)))
  return Object.entries(pending).some(
    ([key, t]) => t.deleted && isOldKey(key) && !here.has(key.slice(DAY.length).split(/[|#]/)[0])
  )
}
