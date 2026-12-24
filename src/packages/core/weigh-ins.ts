// Several weigh-ins a day, each with its time (#859).
//
// To everything that reads it, S.bodyweight is one entry per day, `{ d, w, t, src? }`, sorted by day, with the day's
// readings in it:
//
//   { d: '2026-10-28', w: 80.1, t: 1761675000000,
//     ins: [ { id: 'k3x9a', d: '2026-10-28', at: '07:12', w: 80.1, t: 1761630000000 },
//            { id: 'p0q2c', d: '2026-10-28', at: '21:40', w: 81.0, t: 1761675000000, src: 'health', sid: '…' } ] }
//
//   - `ins` is what is kept: each reading is a record of its own in the sync, by an `id` that never changes (root
//     docs/design/SYNC.md). `at` is the local time of day ('HH:MM', null when it is not known), `w` the weight in the
//     profile's unit, `t` when it was typed, or taken where it was read in, `src` where from, `sid` the health hub's own id
//     of the sample. A reading that a scale gave has `seen: { t, kg }`, the moment and the kilograms measured, which stay
//     when somebody corrects it, and in `body` what else it measured (body-values.ts), its masses in kg.
//   - The rest of the day is worked out from its readings (dayFrom) and kept nowhere. `w` is the day's one value as the
//     profile's "Daily value" setting (S.bwDaily: 'first', the default, since a morning weight is the one worth
//     comparing, 'avg' or 'last') picks it. Every chart, the trend, the goal line, the widgets and the MCP server
//     read `w` and so all agree.
//   - A reading that somebody deletes leaves its moment and weight in S.weighInsGone, by its id, so that no copy of it
//     comes back from the health hub or an import.
//
// Up to v0.71 the day was the record, and a reading's id was unique only within it. reading-ids.ts gives those their ids,
// wherever such a day turns up (a save, a backup, a day written by a script).

import { numberOf, textOf } from './any-value.ts'
import type { BodyValues } from './body-values.ts'
import type { ISODate, Millis, WeighInGone } from './model.ts'
import { dailyValue, fixedIds, isFixed } from './reading-ids.ts'
import { clockOf, dayOf as calendarDayOf, instantAt, isDay, isInstant } from './time.ts'

export { dailyValue }
export type DailyMode = 'first' | 'avg' | 'last'
export const DAILY_MODES: readonly DailyMode[] = ['first', 'avg', 'last']
export const DEFAULT_TIME = '08:00'
const LB_PER_KG = 2.2046226218

/** One weigh-in of a day (see the header). */
export interface Reading extends ReadingFields {
  id: string
}
interface ReadingFields {
  /** Its day. */
  d?: ISODate
  /** Local time of day, 'HH:MM', or null when it is not known. */
  at?: string | null
  /** In the profile's unit. */
  w: number
  /** When it was typed or last corrected; when it was taken, for one that was read in. */
  t?: Millis
  /** 'health', 'scale', 'openscale', or a file it was read from. */
  src?: string
  /** The health hub's own id of the sample. */
  sid?: string
  /** What a scale measured, and when, however the reading was corrected since. */
  seen?: Seen
  /** What else the scale measured (body-values.ts). */
  body?: BodyValues
  [key: string]: unknown
}
/** The moment and the weight of a weigh-in as measured. Always in kg. */
export interface Seen {
  t: Millis
  kg: number
}

/** A reading as stored: an older or hand-edited profile can hold a number for its id. */
export interface StoredReading extends ReadingFields {
  id: string | number
}

/** One day of S.bodyweight. */
export interface WeighInDay {
  d: ISODate
  /** The day's one value (the daily mode's pick of the readings). */
  w: number | null
  t?: Millis
  src?: string
  ins?: StoredReading[]
  [key: string]: unknown
}

/** What a reading is written from (addWeighIn). */
export interface ReadingInput {
  d: ISODate
  at?: string | null
  w: number | string | null | undefined
  t?: Millis
  id?: string | null
  src?: string | null
  sid?: string | null
  seen?: Seen | null
  body?: BodyValues | null
}

/** What these helpers read and write of the profile. */
export interface WeighInState {
  bodyweight?: (WeighInDay | null)[]
  bwDaily?: unknown
  unit?: unknown
  weighInsGone?: Record<string, WeighInGone | null | undefined>
}

/** What Undo needs to put a removed reading back. */
export interface WeighInUndo {
  d: ISODate
  reading: Reading
}

type Obj = Record<string, unknown>
const list = <T>(v: readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? (v as readonly T[]) : [])
const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number => numberOf(v) || 0
const round1 = (n: unknown): number => Math.round(numberOf(n) * 10) / 10
const round2 = (n: number): number => Math.round(n * 100) / 100
const p2 = (n: number): string => String(n).padStart(2, '0')

/** The profile's choice of daily value; anything unknown reads as 'first'. */
export const dailyModeOf = (S: { bwDaily?: unknown } | null | undefined): DailyMode =>
  DAILY_MODES.find(m => m === S?.bwDaily) ?? 'first'

/** Local calendar day of a time in ms, 'YYYY-MM-DD'. */
export const dayOf = (ms: Millis): ISODate => calendarDayOf(ms)
/** Local time of day of a time in ms, 'HH:MM'. */
export const timeOf = (ms: Millis): string => clockOf(ms)
/** A clean 'HH:MM', or null. */
export function cleanTime(v: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(typeof v === 'string' ? v.trim() : '')
  if (!m?.[1] || !m[2] || +m[1] > 23 || +m[2] > 59) return null
  return `${p2(+m[1])}:${m[2]}`
}
/** The moment a reading was taken, in local time: its day at its time (noon without one). */
export function readingAt(d: string, at?: string | null): Millis {
  const tm = cleanTime(at) ?? '12:00'
  if (isDay(d)) return instantAt(d, tm)
  // Not a calendar day (an old or hand-edited backup): read the way Date always read it.
  const [y = Number.NaN, mo, da] = d.split('-').map(Number)
  const [h = 12, mi = 0] = tm.split(':').map(Number)
  // oxlint-disable-next-line forklift/no-hand-made-days -- what time.ts would refuse
  return new Date(y, (mo || 1) - 1, da || 1, h, mi, 0, 0).getTime()
}

/** A short id made from a string: the same on every device (a weigh-in read from the health store). */
export function hashId(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

/** A new reading id: short, random, unique enough within a profile. */
export const newReadingId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

// Readings by time of day; one without a time first (an old weigh-in was nearly always the
// morning's), then by when it was entered. Never a tie: every device has them in one order.
const byTime = (a: Reading, b: Reading): number => {
  const x = a.at || ''
  const y = b.at || ''
  return x < y ? -1 : x > y ? 1 : num(a.t) - num(b.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** The time of a reading. One from before a day had several says none: the moment it was typed is it, when that was on its
    own day. Worked out where it is read, since only the device knows the zone. */
function clockIn(r: Obj): string | null {
  if (r.at !== undefined) return cleanTime(r.at)
  const t = num(r.t)
  return t > 0 && r.d !== undefined && dayOf(t) === r.d ? timeOf(t) : null
}
function cleanReading(r: unknown): Reading | null {
  if (!isMap(r) || r.id == null || !(numberOf(r.w) > 0)) return null
  const out: Reading = { ...r, id: textOf(r.id), at: clockIn(r), w: numberOf(r.w) }
  if (out.t != null) out.t = num(out.t)
  return out
}
const readingOrNot = (r: Reading | null): r is Reading => r !== null

/** The readings of one day, sorted by time, whichever version of the app wrote it. */
export function readingsOf(e: unknown): Reading[] {
  if (!isMap(e)) return []
  const kept = isFixed(e) ? (e.ins as unknown[]) : fixedIds([e]).map(x => x.data)
  return kept.map(cleanReading).filter(readingOrNot).sort(byTime)
}

/* ---- the days and their records ---- */

/** A reading as a record: its id, and all that is kept of it. What is no reading goes by its place in the list. */
export interface ReadingRecord {
  id: string
  data: unknown
}

/** S.bodyweight as records, one for each reading. */
export function readingRecords(days: readonly unknown[], mode?: string): ReadingRecord[] {
  if (!days.every(isFixed)) return fixedIds(days, mode)
  const all = days.flatMap(day => day.ins)
  const ids = new Set(all.map(r => r.id))
  // Two that say one id: the second gets another.
  return ids.size === all.length ? all.map(data => ({ id: data.id, data })) : fixedIds(days, mode)
}

/** The day that these readings make. The readings themselves go in as they are. */
export function dayFrom(d: ISODate, readings: readonly unknown[], mode: string): WeighInDay {
  // By the time they say themselves. What only the moment of typing tells of one depends on the zone it is read in, and
  // the server and every device have to come to one value.
  const clean = new Map(readings.map(r => [r, cleanReading(isMap(r) && r.at === undefined ? { ...r, at: null } : r)]))
  // One that can't be read has no time either; it is set aside where the profile is read.
  const none: Reading = { id: '', w: 0 }
  const ins = [...readings].sort((a, b) => byTime(clean.get(a) ?? none, clean.get(b) ?? none)) as StoredReading[]
  const t = Math.max(0, ...ins.map(r => num(r?.t)))
  const day: WeighInDay = { d, w: dailyValue(ins, mode), ...(t ? { t } : {}), ins }
  const src = ins[0]?.src
  if (src && ins.every(r => r?.src)) day.src = src
  return day
}

/** Records as S.bodyweight. `was`: the days before, of which the ones that stay the same are taken. */
export function daysFrom(
  records: Iterable<ReadingRecord>,
  mode: string,
  was: readonly (WeighInDay | null)[] = []
): WeighInDay[] {
  const by = new Map<string, unknown[]>()
  for (const { data } of records) {
    // What is no reading is no part of a day; it is set aside where the profile is read.
    if (!isMap(data) || typeof data.d !== 'string' || !data.id) continue
    const { d } = data
    const has = by.get(d)
    if (has) has.push(data)
    else by.set(d, [data])
  }
  const before = new Map(was.map(day => [day?.d, day]))
  const days = [...by].map(([d, readings]) => {
    const day = dayFrom(d, readings, mode)
    const old = before.get(d)
    const same =
      old?.w === day.w &&
      Array.isArray(old.ins) &&
      old.ins.length === day.ins?.length &&
      old.ins.every((r, i) => r === day.ins?.[i])
    return same && old && old.t === day.t && old.src === day.src ? old : day
  })
  return days.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
}

/** The value of every day worked out anew (S mutated), for a change of S.bwDaily. */
export function settleAll<S extends WeighInState | null | undefined>(S: S, mode: string = dailyModeOf(S)): S {
  if (S && Array.isArray(S.bodyweight)) S.bodyweight = daysFrom(readingRecords(S.bodyweight, mode), mode)
  return S
}

/* ---- changing them ---- */

/** Writes the readings of these days (S mutated); a day left without any goes. */
export function putDays(S: WeighInState, days: Map<ISODate, readonly StoredReading[]>, mode: string): void {
  const rest = list(S.bodyweight).filter(b => b && !days.has(b.d)) as WeighInDay[]
  const made = [...days].filter(([, ins]) => ins.length).map(([d, ins]) => dayFrom(d, ins, mode))
  S.bodyweight = [...rest, ...made].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
}
/** The readings a day keeps, as they are stored. */
const storedOn = (S: WeighInState | null | undefined, d: ISODate): StoredReading[] =>
  readingRecords(list(S?.bodyweight).filter(b => b?.d === d)).map(r => r.data as StoredReading)

/** Takes an id off the list of deleted ones: it is here again. */
function isBack(S: WeighInState, id: string): void {
  if (!isMap(S.weighInsGone) || !Object.hasOwn(S.weighInsGone, id)) return
  S.weighInsGone = Object.fromEntries(Object.entries(S.weighInsGone).filter(([k]) => k !== id))
}

/** The one of a day that `r` is a correction of: by its id, or for a typed one a typed one of that minute, or what a scale gave
    of the same weigh-in. Of that the typed weight counts, and what the scale said stays on it. */
function sameOf(had: readonly StoredReading[], r: Reading, unit: unknown): StoredReading | undefined {
  const isTyped = (x: StoredReading): boolean => !x.src && !!r.at && clockIn(x) === r.at
  const same = had.find(x => textOf(x.id) === r.id || (!r.src && isTyped(x)))
  const own = r.src ? null : measured(r, unit)
  if (same || !own) return same
  return had.find(x => {
    const was = x.src ? cleanReading(x) : null
    const seen = was && measured(was, unit)
    return !!seen && sameWeighIn(seen, own)
  })
}

/**
 * Adds a reading to S.bodyweight (mutated): on day `d` at time `at` ('HH:MM'). A reading at the
 * same time on that day is corrected instead (a second save of the same weigh-in), unless one of
 * them was read in from elsewhere. One typed is also a correction of the same weigh-in from a scale (sameWeighIn). `t` is when it was entered; the rest as in the
 * header. Returns the reading, or null when the weight is no weight.
 */
export function addWeighIn(
  S: WeighInState,
  { d, at = null, w, t = Date.now(), id = null, src = null, sid = null, seen = null, body = null }: ReadingInput,
  mode: string = dailyModeOf(S)
): Reading | null {
  const n = round1(w)
  if (!(n > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null
  const tm = cleanTime(at)
  const r: Reading = {
    id: id || newReadingId(),
    d,
    at: tm,
    w: n,
    t: num(t),
    ...(src ? { src } : {}),
    ...(sid ? { sid } : {}),
    ...(seen ? { seen } : {}),
    ...(body ? { body } : {})
  }
  const had = storedOn(S, d)
  const same = sameOf(had, r, S.unit)
  const next = same ? { ...same, ...r, id: textOf(same.id) } : r
  if (same && !src) {
    delete next.src
    delete next.sid
  }
  putDays(S, new Map([[d, [...had.filter(x => x !== same), next]]]), mode)
  isBack(S, next.id)
  return next
}

/** What was measured, as far as it is known, for telling whether another copy is of the same weigh-in: a typed one has only
    its minute, and one without a time nothing. */
export function measured(r: Reading, unit: unknown): Seen | null {
  const { seen } = r
  if (seen && isInstant(seen.t) && seen.kg > 0) return { t: seen.t, kg: seen.kg }
  const at = cleanTime(r.at)
  const minute = at && r.d && isDay(r.d) ? instantAt(r.d, at) : null
  const t = r.src && isInstant(r.t) && isMoment(r.t, minute) ? r.t : minute
  return t === null ? null : { t, kg: unit === 'lb' ? r.w / LB_PER_KG : r.w }
}
const QUARTER_MS = 15 * 60_000
/** Whether `t` of a reading that was read in is when it was taken: an Undo of an earlier version put its own moment there.
    The minutes agree, and the hours only where the phone is still in the same time zone. */
function isMoment(t: Millis, minute: Millis | null): boolean {
  if (minute === null) return true
  const off = t - minute
  return Math.abs(off) < 15 * 60 * 60_000 && ((off % QUARTER_MS) + QUARTER_MS) % QUARTER_MS < 60_000
}
/** Two readings this close together, of about the same weight, are one weigh-in. */
export const SAME_MS = 5 * 60_000
export const SAME_KG = 0.2
/** Whether two readings are of the same weigh-in. */
export const sameWeighIn = (a: Seen, b: Seen): boolean =>
  Math.abs(a.t - b.t) <= SAME_MS && round2(Math.abs(a.kg - b.kg)) <= SAME_KG

/** Whether a weigh-in like this was deleted here, whichever copy of it. */
export const wasRemoved = (S: WeighInState | null | undefined, w: Seen): boolean =>
  Object.values(S?.weighInsGone ?? {}).some(
    g => !!g && isInstant(g.t) && numberOf(g.kg) > 0 && sameWeighIn({ t: g.t, kg: numberOf(g.kg) }, w)
  )

/**
 * Removes one reading (S mutated), and notes that it is gone. The last reading of a day takes the day with it.
 * Returns what Undo needs to put it back, or null when it is not there.
 */
export function removeWeighIn(
  S: WeighInState | null | undefined,
  d: ISODate,
  id: string | number,
  now: Millis = Date.now(),
  mode: string = dailyModeOf(S)
): WeighInUndo | null {
  const had = storedOn(S, d)
  const it = had.find(r => textOf(r.id) === String(id))
  const reading = cleanReading(it)
  if (!S || !it || !reading) return null
  putDays(S, new Map([[d, had.filter(r => r !== it)]]), mode)
  S.weighInsGone = { ...S.weighInsGone, [reading.id]: { ...measured(reading, S.unit), _ts: num(now) } }
  return { d, reading: { ...it, id: reading.id } }
}

/** Undo of removeWeighIn: the reading back on its day, as it was. Mutates S. */
export function restoreWeighIn(
  S: WeighInState,
  undo: WeighInUndo | null | undefined,
  mode: string = dailyModeOf(S)
): boolean {
  if (!undo?.reading) return false
  const had = storedOn(S, undo.d)
  if (had.some(r => textOf(r.id) === undo.reading.id)) return false
  putDays(S, new Map([[undo.d, [...had, undo.reading]]]), mode)
  isBack(S, undo.reading.id)
  return true
}

/**
 * Changes one reading: its weight, its time, its day. It stays the same reading, by its id. What was measured, for one that
 * was read in, is noted on it. Returns the reading's day and id, or null. Mutates S.
 */
export function editWeighIn(
  S: WeighInState | null | undefined,
  d: ISODate,
  id: string | number,
  { d: to = d, at, w }: { d?: ISODate; at?: string | null; w?: number | null } = {},
  now: Millis = Date.now(),
  mode: string = dailyModeOf(S)
): { d: ISODate; id: string } | null {
  const had = storedOn(S, d)
  const it = had.find(r => textOf(r.id) === String(id))
  const old = cleanReading(it)
  if (!S || !it || !old) return null
  const seen = old.src || old.seen ? measured({ ...old, d }, S.unit) : null
  const { src: _, sid: __, ...rest } = it
  const next: StoredReading = {
    ...rest,
    id: old.id,
    d: to,
    at: cleanTime(at !== undefined ? at : old.at),
    w: round1(w ?? old.w),
    t: num(now),
    ...(seen ? { seen } : {})
  }
  const others = had.filter(r => r !== it)
  // On another day at the minute of one that is typed there: that one is corrected, as in addWeighIn.
  const there = to === d ? others : storedOn(S, to).filter(r => r.src || !next.at || clockIn(r) !== next.at)
  putDays(S, new Map([...(to === d ? [] : [[d, others] as const]), [to, [...there, next]]]), mode)
  return { d: to, id: old.id }
}

/** Every reading of S.bodyweight as one flat list, oldest first: [{ d, id, at, w, t, src }]. */
export function allReadings(
  bodyweight: readonly (WeighInDay | null | undefined)[] | null | undefined
): (Reading & { d: ISODate })[] {
  const out: (Reading & { d: ISODate })[] = []
  for (const e of list(bodyweight)) {
    if (!e?.d) continue
    for (const r of readingsOf(e)) out.push({ ...r, d: e.d })
  }
  return out.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : byTime(x, y)))
}

/**
 * The time the weigh-in sheet starts on: now for today; for an earlier day the time of that
 * day's first reading, or 08:00.
 */
export function defaultTimeFor(
  S: WeighInState | null | undefined,
  d: ISODate,
  today: ISODate,
  now: Millis = Date.now()
): string {
  if (d === today) return timeOf(now)
  const day = list(S?.bodyweight).find(b => b?.d === d)
  const first = day ? readingsOf(day)[0] : null
  return first?.at || DEFAULT_TIME
}
