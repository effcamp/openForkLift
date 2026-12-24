// A copy that a version up to v0.71 left, with its weigh-ins and measurements by the ids that never change
// (core/reading-ids.ts), and the lists of the sync by the same. There a day was one record, named by its day and last edit. The
// server made the same of its own (packages/db/weigh-in-ids.ts) and tells all of it anew, so each device comes to it
// without asking. Whether a copy is one of before it says itself: a reading has its day, and a record's name has none.
import { drop, keyOf, type Times } from '../../lib/edit-list.ts'
import { asState } from './defaults.ts'
import { type Doc, type Recs } from './types.ts'
import { type State } from '@forklift/core/model'
import { numberOf, textOf } from '@forklift/core/any-value'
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
      ? Object.entries(day.gone).map(
          ([rid, when]) => [`${textOf(day.d)}.${rid}`, { _ts: numberOf(when) || 0 }] as const
        )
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

/** A day, and when it was last edited, as the name of its record says. */
const dayIn = (key: string): [d: string, t: number] => {
  const [d = '', t] = key.slice(DAY.length).split(/[|#]/)
  return [d, Number(t) || 0]
}
/** Whether a reading is as it was in the day of that time. Typing or correcting one gave it a time later than its day had; one
    that was read in says when it was taken, which tells nothing. */
const isUntouched = (r: unknown, t: number) => isMap(r) && !r.src && numberOf(r.t) > 0 && numberOf(r.t) <= t

/** The lists of the sync by the same ids: each reading has the times of its day. `S`: the copy they go with, as it was
    saved; `known`: what the server had. Of a day that was edited since, the server has the readings that were not touched, or
    another device's later version of them: those do not wait. They have the time of the day all the same, which the server may
    have got without an answer, so that an edit from now on is later than it. */
export function listsInFixedIds(r: Recs, S: Doc, known: string[]): Recs {
  const { readings, gone } = fixedIn(S)
  const sent = new Map<string, number>()
  for (const [d, t] of known.filter(isOldKey).map(dayIn)) sent.set(d, Math.max(t, sent.get(d) ?? 0))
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
  const [confirmed, pending] = [fixed(r.confirmed), fixed(r.pending)]
  for (const { id, data } of readings) {
    const key = keyOf('weigh_in', id)
    const p = pending[key]
    if (!p || !isUntouched(data, sent.get(textOf((data as Doc).d)) ?? 0)) continue
    confirmed[key] = { at: Math.max(p.at, confirmed[key]?.at ?? 0) }
    drop(pending, key)
  }
  return { ...r, confirmed, pending }
}

/** Whether a day of weigh-ins may have been deleted here that the server still has: what was in it, by the ids of now, only
    the server knows. Weighed again since, the day is there with nothing of the one that was (or with all of that corrected). */
export function deletedDays(pending: Recs['pending'], S: Doc, known: string[]): boolean {
  const here = new Map(listIn(S, 'bodyweight').flatMap(day => (isMap(day) ? [[day.d, day] as const] : [])))
  const isAnother = (day: Doc, t: number) =>
    !day.gone && Array.isArray(day.ins) && !day.ins.some((r: Doc) => (t ? isUntouched(r, t) : r?.id === '0'))
  return Object.entries(pending).some(([key, p]) => {
    if (!p.deleted || !isOldKey(key)) return false
    const [d, t] = dayIn(key)
    const day = here.get(d)
    return !day || (known.includes(key) && isAnother(day, t))
  })
}
