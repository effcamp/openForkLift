// A copy that a version up to v0.71 left, with its weigh-ins and measurements by the ids that never change
// (core/reading-ids.ts), and the lists of the sync by the same. There a day was one record, named by its day and last edit. The
// server made the same of its own (packages/db/weigh-in-ids.ts) and tells all of it anew, so each device comes to it
// without asking. Whether a copy is one of before it says itself: a reading has its day, and a record's name has none.
// With step 9 of #502 the part about the lists goes. Backups of every version can be opened, so the rest stays.
import { drop, keyOf, timesIn, type Confirmed, type GoneDay, type Times } from '../../lib/edit-list.ts'
import { hashOf } from '../../lib/set-aside.ts'
import { asState } from './defaults.ts'
import { type AdoptMark, type Recs } from './types.ts'
import { type State } from '@forklift/core/model'
import { fixReadings, isFixed, isOldName, measurementsWithIds, oldNames, type Fixed } from '@forklift/core/reading-ids'
import { dailyModeOf, daysFrom } from '@forklift/core/weigh-ins'

type Doc = Record<string, unknown>
const listIn = (S: Doc, field: string) => (Array.isArray(S[field]) ? (S[field] as unknown[]) : [])
const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)

function fixedIn(S: Doc): Fixed & { days: unknown[]; names: string[] } {
  const days = listIn(S, 'bodyweight')
  const names = oldNames(days)
  return {
    days,
    names,
    ...fixReadings(
      days.map((day, i) => ({ name: names[i] ?? '', day })),
      dailyModeOf(S)
    )
  }
}

/** The copy by its fixed ids; the very same one when it has them. A reading that was deleted from a day that has others
    goes to the list of those (S.weighInsGone). */
export function inFixedIds(S: State): State {
  const measurements = measurementsWithIds(listIn(S, 'measurements'))
  const out = measurements === S.measurements || !S.measurements ? S : asState({ ...S, measurements })
  if (listIn(S, 'bodyweight').every(isFixed)) return out
  const { readings, days } = fixedIn(S)
  const live = new Set(readings.map(r => r.id))
  const gone = days.flatMap(day =>
    isMap(day) && isMap(day.gone)
      ? Object.entries(day.gone).map(([rid, when]) => [`${String(day.d)}.${rid}`, { _ts: Number(when) || 0 }] as const)
      : []
  )
  const removed = Object.fromEntries(gone.filter(([id]) => !live.has(id)))
  return asState({
    ...out,
    bodyweight: daysFrom(readings, dailyModeOf(S)),
    ...(gone.length ? { weighInsGone: { ...removed, ...S.weighInsGone } } : {})
  })
}

const DAY = 'weigh_in:'
const isOldKey = (key: string) => key.startsWith(DAY) && isOldName(key.slice(DAY.length))
/** A reading, or a measurement, has no place of its own any more: it goes by its day. */
const unplaced = <T extends Times>({ ord: _, movedAt: __, ...t }: T) => t

/** The lists of the sync by the same ids. `S`: the copy they go with, as it was saved. What was edited in a day is every
    reading of it, at the time of that edit: nothing says which. */
export function listsInFixedIds(r: Recs, S: Doc): Recs {
  const [confirmed, pending] = [{ ...r.confirmed }, { ...r.pending }]
  for (const map of [confirmed, pending])
    for (const key of Object.keys(map)) if (key.startsWith('measurement:')) map[key] = unplaced(map[key] as Confirmed)
  const old = new Set([...Object.keys(confirmed), ...Object.keys(pending)].filter(isOldKey))
  if (!old.size) return { ...r, confirmed, pending }
  const days: Record<string, GoneDay> = { ...r.days }
  const { readings, gone } = fixedIn(S)
  const from = [...readings, ...gone.map(g => ({ ...g, data: null }))]
  for (const { id, data, from: name } of from) {
    const [key, was] = [keyOf('weigh_in', id), DAY + name]
    const dead = data === null ? { deleted: true as const } : {}
    const [c, p] = [r.confirmed[was], r.pending[was]]
    if (c && !confirmed[key]) confirmed[key] = { ...unplaced(c), ...dead }
    if (p) pending[key] = { ...unplaced(p), ...dead }
  }
  for (const key of old) {
    const [c, p] = [r.confirmed[key], r.pending[key]]
    // What was in a day that was deleted, or written anew, only the server can tell.
    if (p?.deleted && c && !c.deleted)
      days[key] = { d: key.slice(DAY.length, DAY.length + 10), was: c.at, at: p.at, ...(c.guess ? { guess: true } : {}) }
    drop(confirmed, key)
    drop(pending, key)
  }
  return { ...r, confirmed, pending, ...(Object.keys(days).length ? { days } : {}) }
}

/** What a copy held as a sign-in began (since.ts `had`), by the same ids. A day that was edited since says nothing: its
    readings count as edited since. */
export function hadInFixedIds(had: AdoptMark['had'], S: Doc): AdoptMark['had'] {
  if (!had || !Object.keys(had).some(key => isOldKey(key) || key.startsWith('measurement:'))) return had
  const next = { ...had }
  const { readings, days, names } = fixedIn(S)
  const same = new Set(names.filter((name, i) => had[DAY + name] === hashOf(days[i])))
  for (const key of Object.keys(had)) if (isOldKey(key)) drop(next, key)
  for (const { id, data, from } of readings) if (same.has(from)) next[DAY + id] = hashOf(data)
  const list = listIn(S, 'measurements')
  measurementsWithIds(list).forEach((now, i) => {
    const key = keyOf('measurement', String((now as Doc | null)?.id))
    if (now !== list[i] && had[key] === hashOf(list[i])) next[key] = hashOf(now)
  })
  return next
}

/** A measurement as it was before it said its name. */
export const withoutId = (x: unknown) =>
  isMap(x) && typeof x.id === 'string' && isOldName(x.id) ? (({ id: _, ...rest }) => rest)(x) : x
/** A day as it was, where mending something in the copy (lib/saved-data.ts) has given its readings their ids already. */
export function dayBefore(day: unknown): unknown {
  if (!isMap(day) || !isFixed(day)) return day
  const start = `${String(day.d)}.`
  const own = (day.ins as Doc[]).map(({ d: _, ...r }) => ({
    ...r,
    id: String(r.id).startsWith(start) ? String(r.id).slice(start.length) : r.id
  }))
  const [first] = own
  if (own.length !== 1 || first?.id !== '0' || 'at' in first) return { ...day, ins: own }
  const { id: _, ...bare } = first
  return { d: day.d, ...bare }
}

/** The weigh-ins and measurements of a copy as a version up to v0.71 named them, for its notes of before the lists
    (old-recs.ts), and which of today's records are of which. */
export function oldRows(S: Doc): { rows: { key: string; data: unknown }[]; keyBefore: (key: string) => string } {
  const { readings, days, names } = fixedIn(S)
  const measurements = listIn(S, 'measurements')
  const ids = oldNames(measurements)
  const before = new Map(readings.map(r => [DAY + r.id, DAY + r.from]))
  return {
    rows: [
      ...days.map((day, i) => ({ key: DAY + (names[i] ?? ''), data: dayBefore(day) })),
      ...measurements.map((x, i) => ({ key: 'measurement:' + (ids[i] ?? ''), data: withoutId(x) }))
    ],
    keyBefore: key => before.get(key) ?? key
  }
}

/** Only the times of a day's reading that the server still has and this copy deleted with its day. */
export function deletedWithDay(
  days: Recs['days'],
  rec: { kind: string; at: number; data: unknown }
): Times | null {
  if (rec.kind !== 'weigh_in' || !days) return null
  const d = isMap(rec.data) ? rec.data.d : null
  const gone = Object.values(days).filter(g => g.d === d && (g.guess ? rec.at <= g.was : rec.at === g.was))
  return gone.length ? { ...timesIn(undefined), at: Math.max(...gone.map(g => g.at)), deleted: true } : null
}
