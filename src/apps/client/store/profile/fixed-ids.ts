// A copy that a version up to v0.71 left, with its weigh-ins and measurements by the ids that never change
// (core/reading-ids.ts), and the lists of the sync by the same. There a day was one record, named by its day and last edit. The
// server made the same of its own (packages/db/weigh-in-ids.ts) and tells all of it anew, so each device comes to it
// without asking. Whether a copy is one of before it says itself: a reading has its day, and a record's name has none.
// With step 9 of #502 the part about the lists goes. Backups of every version can be opened, so the rest stays.
import {
  drop,
  keyOf,
  onTop,
  recordsIn,
  timesOf,
  type Confirmed,
  type GoneDay,
  type Marks,
  type TimedRecord,
  type Times
} from '../../lib/edit-list.ts'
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
    goes to the list of those (S.weighInsGone). `was`: the copy as it was saved, where something in it was mended since.
    `sync`: its lists, of which each day that was deleted whole is noted as well, for Health Connect. */
export function inFixedIds(S: State, was: Doc = S, sync: Recs | null = null): State {
  const measurements = measurementsWithIds(listIn(S, 'measurements'))
  const named = measurements === S.measurements || !S.measurements ? S : asState({ ...S, measurements })
  const out = withGoneDays(named, sync)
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

function withGoneDays(S: State, sync: Recs | null): State {
  const here = new Set((S.bodyweight ?? []).map(b => b.d))
  // Once: a backup or a reset since may have taken the note away again, which the lists know.
  const isKnown = (d: string) => !!sync && !!timesOf(sync, keyOf('map_entry', 'weighInsGone:' + d))
  const gone = Object.values(sync?.days ?? {}).filter(g => !here.has(g.d) && !S.weighInsGone?.[g.d] && !isKnown(g.d))
  if (!gone.length) return S
  return asState({
    ...S,
    weighInsGone: { ...S.weighInsGone, ...Object.fromEntries(gone.map(g => [g.d, { _ts: g.at }])) }
  })
}

const DAY = 'weigh_in:'
const isOldKey = (key: string) => key.startsWith(DAY) && isOldName(key.slice(DAY.length))
/** A reading, or a measurement, has no place of its own any more: it goes by its day. */
const unplaced = <T extends Times>({ ord: _, movedAt: __, ...t }: T) => t

function unplaceMeasurements(map: Record<string, Confirmed>): void {
  for (const [key, t] of Object.entries(map)) if (key.startsWith('measurement:')) map[key] = unplaced(t)
}
/** A day that waits to be deleted, or was written anew: what was in it only the server can tell. */
function goneDay(key: string, c: Confirmed | undefined, p: Times | undefined): GoneDay | null {
  if (!p?.deleted || c?.deleted) return null
  const [d = '', t] = key.slice(DAY.length).split(/[|#]/)
  return { d, was: c?.at ?? null, t: Number(t) || 0, at: p.at, ...(c?.guess ? { guess: true } : {}) }
}

/** Per day, the version of it that the server is known to have: when it was edited, and by the time in its name. */
function sentDays(confirmed: Recs['confirmed']): Map<string, { at: number; t: number }> {
  const out = new Map<string, { at: number; t: number }>()
  for (const [key, c] of Object.entries(confirmed)) {
    if (!isOldKey(key) || c.deleted || c.guess) continue
    const [d = '', t] = key.slice(DAY.length).split(/[|#]/)
    if (Number(t) > (out.get(d)?.t ?? 0)) out.set(d, { at: c.at, t: Number(t) })
  }
  return out
}
/** Whether a reading is as it was in that version. Typing or correcting one gave it a time later than its day had; one that
    was read in says when it was taken, which tells nothing. */
const isUntouched = (r: unknown, t: number) => isMap(r) && !r.src && Number(r.t) > 0 && Number(r.t) <= t

/** The lists of the sync by the same ids. `S`: the copy they go with, as it was saved. An edit of a day that waits is one of
    each reading that was touched since the server had the day. The others go with the time they had then: that is nothing
    to a server that has them, and later than nothing to one that has not. The edit may have got there without an answer, and
    the server has all of the day by its time then: so that is confirmed, for an edit from now on to be later than. */
export function listsInFixedIds(r: Recs, S: Doc): Recs {
  const [confirmed, pending] = [{ ...r.confirmed }, { ...r.pending }]
  for (const map of [confirmed, pending]) unplaceMeasurements(map)
  const old = new Set([...Object.keys(confirmed), ...Object.keys(pending)].filter(isOldKey))
  if (!old.size) return { ...r, confirmed, pending }
  const days: Record<string, GoneDay> = { ...r.days }
  const { readings, gone } = fixedIn(S)
  const sentAs = sentDays(r.confirmed)
  const from = [...readings, ...gone.map(g => ({ ...g, data: null }))]
  for (const { id, data, from: name } of from) {
    const [key, was] = [keyOf('weigh_in', id), DAY + name]
    const dead = data === null ? { deleted: true as const } : {}
    const [c, p] = [r.confirmed[was], r.pending[was]]
    if (c && !confirmed[key]) confirmed[key] = { ...unplaced(c), ...dead }
    const sent = p && isMap(data) ? sentAs.get(String(data.d)) : undefined
    if (p && sent && isUntouched(data, sent.t)) {
      pending[key] = { at: sent.at }
      confirmed[key] = { at: Math.max(p.at, sent.at) }
    } else if (p) pending[key] = { ...unplaced(p), ...dead }
  }
  for (const key of old) {
    const day = goneDay(key, r.confirmed[key], r.pending[key])
    if (day) days[key] = day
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
  const start = `${day.d}.`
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

/** Which of these records of the server were in a day that was deleted here (`days`), and when that was. */
function deletedWithDays(days: Record<string, GoneDay>, records: TimedRecord[]): Map<TimedRecord, number> {
  const dayOf = (r: TimedRecord) => (r.kind === 'weigh_in' && !r.deleted && isMap(r.data) ? r.data.d : undefined)
  const out = new Map<TimedRecord, number>()
  for (const g of Object.values(days)) {
    const there = records.filter(r => dayOf(r) === g.d)
    // The server has the version that was not answered where it has a reading of that very time.
    g.was ??= there.find(r => !!g.t && (r.data as Doc).t === g.t)?.at ?? null
    const { was } = g
    if (was === null) continue
    for (const r of there) if (g.guess ? r.at <= was : r.at === was) out.set(r, Math.max(g.at, out.get(r) ?? 0))
  }
  return out
}

/** What was in a day of weigh-ins that was deleted here while a day was one record: it goes now that `records` say which
    readings those were. */
export function goWithDays(S: State, r: Marks, records: TimedRecord[]): void {
  if (!r.days) return
  const here = recordsIn(S, r)
  const next = { ...r.pending }
  for (const [rec, at] of deletedWithDays(r.days, records)) {
    const key = keyOf(rec.kind, rec.id)
    if (!here.has(key) && !next[key]) next[key] = { at: onTop(at, rec.at), deleted: true }
  }
  r.pending = next
}
