// Several weigh-ins a day, each with its time (#859).
//
// S.bodyweight stays what it always was to everything that reads it: one entry per day,
// `{ d, w, t, src? }`, sorted by day, `w` that day's weight and `t` when the day was last edited.
// What is new rides inside the day, where an older app keeps it without knowing it:
//
//   { d: '2026-10-28', w: 80.1, t: 1761630000000,
//     ins: [ { id: 'k3x9a', at: '07:12', w: 80.1, t: 1761630000000 },
//            { id: 'p0q2c', at: '21:40', w: 81.0, t: 1761675000000, src: 'health', sid: '…' } ],
//     gone: { r8a1d: 1761650000000 } }
//
//   - `ins`, the readings of the day: a stable id (unique within the day), `at` the local time
//     of day ('HH:MM', null when it is not known), the weight in the profile's unit, `t` when the
//     reading was last edited, `src` when it was read from the health hub or a file (the same
//     mark the day used to carry), `sid` the hub's own id of the sample.
//   - `gone`, the readings removed from a day that still has others: id → when. A reading edited
//     after its removal comes back, as everywhere else in the sync (lib/sync-merge.ts).
//   - `w` is a mirror: the day's one value as the profile's "Daily value" setting
//     (S.bwDaily: 'first', the default, since a morning weight is the one worth comparing,
//     'avg' or 'last') picks it from the readings. Every chart, the trend, the goal line, the
//     widgets, Wrapped, the Coach and the MCP server read `w` and so all agree.
//   - `t` is the latest stamp of the day: of its readings and of its removals.
//
// A day with no `ins` is a weigh-in from before: one reading, no time, id '0' (readingsOf).
//
// Older apps (1.4.3 and before) merge whole days, the later `t` winning, and edit a day in place
// (`ex.w = n; ex.t = now`). So a day they did not touch travels through them whole, `ins` and all.
// A day they edited has a `t` its readings do not explain and a `w` that is not the daily value:
// that edit is taken as a correction of the reading the daily value came from (absorbLegacyEdit),
// the way that app's user saw it. Deleting a day there deletes the whole day, as it did.

import type { ISODate, Millis } from '../types/model.ts'
import { clockOf, dayOf as calendarDayOf, instantAt, isDay } from './time.ts'

export type DailyMode = 'first' | 'avg' | 'last'
export const DAILY_MODES: readonly DailyMode[] = ['first', 'avg', 'last']
export const DEFAULT_TIME = '08:00'
const LEGACY_ID = '0'

/** One weigh-in of a day (see the header). */
export interface Reading extends ReadingFields {
  id: string
}
interface ReadingFields {
  /** Local time of day, 'HH:MM', or null when it is not known. */
  at: string | null
  /** In the profile's unit. */
  w: number
  /** When it was last edited. */
  t?: Millis
  /** 'health' or a file it was read from. */
  src?: string
  /** The health hub's own id of the sample. */
  sid?: string
  [key: string]: unknown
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
  /** Readings removed from the day: id → when. */
  gone?: Record<string, number>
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
}

/** What these helpers read and write of the profile. */
export interface WeighInState {
  bodyweight?: (WeighInDay | null)[]
  bwDaily?: unknown
}

/** What Undo needs to put a removed reading back. */
export interface WeighInUndo {
  d: ISODate
  reading: Reading
  day: WeighInDay | null
}

type Obj = Record<string, unknown>
const list = <T>(v: readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? (v as readonly T[]) : [])
const drop = (map: object, key: string): void => {
  Reflect.deleteProperty(map, key)
}
const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number => Number(v) || 0
const round1 = (n: unknown): number => Math.round(Number(n) * 10) / 10
const round2 = (n: number): number => Math.round(n * 100) / 100
const p2 = (n: number): string => String(n).padStart(2, '0')
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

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
  return new Date(y, (mo || 1) - 1, da || 1, h, mi, 0, 0).getTime()
}

/** A short id made from a string: the same on every device (a weigh-in read from the health store). */
export function hashId(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

/** A new reading id: short, random, unique enough within a day. */
export const newReadingId = (): string => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3)

// Readings by time of day; one without a time first (an old weigh-in was nearly always the
// morning's), then by when it was entered.
const byTime = (a: Reading, b: Reading): number => {
  const x = a.at || ''
  const y = b.at || ''
  return x < y ? -1 : x > y ? 1 : num(a.t) - num(b.t)
}

function cleanReading(r: unknown): Reading | null {
  if (!isMap(r) || r.id == null || !(Number(r.w) > 0)) return null
  // oxlint-disable-next-line typescript/no-base-to-string -- an id is a string or a number
  const out: Reading = { ...r, id: String(r.id), at: cleanTime(r.at), w: Number(r.w) }
  if (out.t != null) out.t = num(out.t)
  return out
}
const readingOrNot = (r: Reading | null): r is Reading => r !== null

/**
 * The readings of one day, sorted by time. A day from before (`ins` absent) is one reading with
 * id '0', its time the moment it was typed when that was on its own day.
 */
export function readingsOf(e: unknown): Reading[] {
  if (!isMap(e)) return []
  if (Array.isArray(e.ins)) return (e.ins as unknown[]).map(cleanReading).filter(readingOrNot).sort(byTime)
  if (!(Number(e.w) > 0)) return []
  const t = num(e.t)
  const r: Reading = { id: LEGACY_ID, at: t > 0 && dayOf(t) === e.d ? timeOf(t) : null, w: Number(e.w), t }
  if (typeof e.src === 'string' && e.src) r.src = e.src
  return [r]
}

/** How many readings a day holds. */
export const readingCount = (e: unknown): number => readingsOf(e).length

/** The one value of a day from its readings: the first, the average or the last. */
export function dailyValue(
  readings: readonly ({ w?: unknown } | null | undefined)[] | null | undefined,
  mode: string = 'first'
): number | null {
  const rs = list(readings).filter(r => Number(r?.w) > 0)
  const first = rs[0]
  const last = rs.at(-1)
  if (!first || !last) return null
  if (mode === 'last') return Number(last.w)
  if (mode === 'avg') return round2(rs.reduce((s, r) => s + Number(r?.w), 0) / rs.length)
  return Number(first.w)
}

/** The latest stamp a day's readings and removals explain. */
export function stampOf(e: Partial<WeighInDay> | null | undefined): number {
  let m = 0
  for (const r of list(e?.ins)) m = Math.max(m, num((r as StoredReading | null)?.t))
  if (isMap(e?.gone)) for (const v of Object.values(e.gone)) m = Math.max(m, num(v))
  return m
}

/**
 * An older app's edit of a day that has readings (see the header): its `t` moved past what the
 * readings explain and its `w` is not the daily value. The new weight goes to the reading the
 * daily value is read from (the first, or the last for 'last'), as an edit made then. Mutates `e`.
 */
export function absorbLegacyEdit<T>(e: T, mode: string = 'first'): T {
  if (!isMap(e) || !Array.isArray(e.ins) || !e.ins.length) return e
  const day = e as unknown as WeighInDay & { ins: StoredReading[] }
  const st = stampOf(day)
  const t = num(day.t)
  if (t === st || !(Number(day.w) > 0)) return e
  const rs = readingsOf(day)
  if (!rs.length || Number(day.w) === dailyValue(rs, mode)) return e
  const pick = mode === 'last' ? rs.at(-1) : rs[0]
  const r = day.ins.find(x => String(x?.id) === pick?.id)
  if (!r) return e
  r.w = round1(day.w)
  r.t = Math.max(t, st + 1)
  if (day.src) r.src = day.src
  else delete r.src
  day.t = r.t
  return e
}

/**
 * Brings a day's mirror up to date with its readings: `w` the daily value, `t` the latest stamp,
 * `src` only when every reading was read in. Readings removed after their last edit are dropped.
 * A day with readings stays in the readings form. Returns the day, or null when nothing is left.
 * Mutates `e`.
 */
export function settleDay<T>(e: T, mode: string = 'first', { absorb = true }: { absorb?: boolean } = {}): T | null {
  if (!isMap(e)) return null
  if (!Array.isArray(e.ins)) return Number(e.w) > 0 ? e : null
  if (absorb) absorbLegacyEdit(e, mode)
  const day = e as unknown as WeighInDay & { ins: Reading[] }
  const gone: Record<string, unknown> = isMap(day.gone) ? day.gone : {}
  const rs = (day.ins as unknown[])
    .map(cleanReading)
    .filter((r): r is Reading => r !== null && !(num(gone[r.id]) > 0 && num(gone[r.id]) >= num(r.t)))
    .sort(byTime)
  // One id once: the later edit of it.
  const seen = new Map<string, Reading>()
  for (const r of rs) {
    const cur = seen.get(r.id)
    if (!cur || num(r.t) > num(cur.t)) seen.set(r.id, r)
  }
  day.ins = [...seen.values()].sort(byTime)
  if (!day.ins.length) return null
  if (isMap(day.gone)) {
    const g = day.gone
    for (const k of Object.keys(g)) if (!(num(g[k]) > 0)) drop(g, k)
    if (!Object.keys(g).length) delete day.gone
  }
  day.w = dailyValue(day.ins, mode)
  day.t = Math.max(stampOf(day), day.ins.some(r => r.t == null) ? num(day.t) : 0)
  const src = day.ins[0]?.src
  if (day.ins.every(r => r.src)) day.src = src
  else delete day.src
  return e
}

/** settleDay on every day of S.bodyweight (S mutated), for a change of S.bwDaily and after merges. */
export function settleAll<S extends WeighInState | null | undefined>(S: S, mode: string = dailyModeOf(S)): S {
  if (!S || !Array.isArray(S.bodyweight)) return S
  S.bodyweight = S.bodyweight
    .map(e => (isMap(e) && Array.isArray(e.ins) ? settleDay(e, mode) : e))
    .filter(e => e != null)
  return S
}

/**
 * A day turned into the readings form, keeping what it had as reading '0'; a day an older app
 * edited takes that edit in first (absorbLegacyEdit). The writers below change a day only after
 * this, and settle it without looking for such an edit again: their own change is not one.
 * Mutates `e`.
 */
// The day's `ins`, made a list; a stored one may hold nulls, which the callers step over.
type Ins = (StoredReading | null | undefined)[]
function toReadings(e: WeighInDay, mode: string): Ins {
  absorbLegacyEdit(e, mode)
  if (!Array.isArray(e.ins)) {
    e.ins = readingsOf(e)
    delete e.src
  }
  return e.ins
}

const OWN = { absorb: false }
const sortDays = (S: { bodyweight: (WeighInDay | null)[] }): void => {
  // A day is never null here: every writer below finds its day first, and backup-sane drops nulls.
  ;(S.bodyweight as WeighInDay[]).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
}
const days = (S: WeighInState): (WeighInDay | null)[] => (S.bodyweight ??= [])

/**
 * Adds a reading to S.bodyweight (mutated): on day `d` at time `at` ('HH:MM'). A reading at the
 * same time on that day is corrected instead (a second save of the same weigh-in), unless one of
 * them was read in from elsewhere. `t` is when it was entered; `id`, `src` and `sid` as in the
 * header. Returns the reading, or null when the weight is no weight.
 */
export function addWeighIn(
  S: WeighInState,
  { d, at = null, w, t = Date.now(), id = null, src = null, sid = null }: ReadingInput,
  mode: string = dailyModeOf(S)
): Reading | null {
  const n = round1(w)
  if (!(n > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null
  if (!Array.isArray(S.bodyweight)) S.bodyweight = []
  const tm = cleanTime(at)
  const r: Reading = { id: id || newReadingId(), at: tm, w: n, t: num(t) }
  if (src) r.src = src
  if (sid) r.sid = sid
  let day = days(S).find(b => b?.d === d)
  let kept = r.id
  if (!day) {
    day = { d, w: n, t: r.t, ins: [r] }
    days(S).push(day)
  } else {
    const ins = toReadings(day, mode)
    const same = ins.find(x => x != null && (String(x.id) === r.id || (!src && !x.src && tm && cleanTime(x.at) === tm)))
    if (same) {
      kept = String(same.id)
      Object.assign(same, r, { id: same.id })
      if (!src) {
        delete same.src
        delete same.sid
      }
    } else ins.push(r)
    if (isMap(day.gone)) drop(day.gone, r.id)
    day.t = Math.max(num(day.t), num(r.t))
  }
  settleDay(day, mode, OWN)
  sortDays({ bodyweight: days(S) })
  // Settled, every id on the day is a string.
  return (day.ins?.find(x => x.id === kept) as Reading | undefined) ?? r
}

/**
 * Removes one reading (S mutated). The last reading of a day takes the whole day with it, which
 * the store records as a removed day (stampDeletions). Returns what Undo needs to put it back:
 * { d, reading, day } (`day` the whole day when it went), or null.
 */
export function removeWeighIn(
  S: WeighInState | null | undefined,
  d: ISODate,
  id: string | number,
  now: Millis = Date.now(),
  mode: string = dailyModeOf(S)
): WeighInUndo | null {
  const all = S?.bodyweight
  const i = list(all).findIndex(b => b?.d === d)
  const day = all?.[i]
  if (!all || i < 0 || !day) return null
  const rs = readingsOf(day)
  const reading = rs.find(r => r.id === String(id))
  if (!reading) return null
  if (rs.length <= 1) {
    all.splice(i, 1)
    return { d, reading, day: clone(day) }
  }
  const ins = toReadings(day, mode)
  const at = Math.max(num(now), stampOf(day) + 1, num(day.t) + 1)
  day.ins = ins.filter((r): r is StoredReading => r != null && String(r.id) !== reading.id)
  day.gone = { ...(isMap(day.gone) ? day.gone : {}), [reading.id]: at }
  settleDay(day, mode, OWN)
  day.t = at
  return { d, reading, day: null }
}

/**
 * Undo of removeWeighIn: the reading back on its day, stamped as edited now so a device that
 * synced the removal keeps it too. A whole day comes back as it was (the store marks it as added
 * back). Mutates S.
 */
export function restoreWeighIn(
  S: WeighInState,
  undo: WeighInUndo | null | undefined,
  now: Millis = Date.now(),
  mode: string = dailyModeOf(S)
): boolean {
  if (!undo?.reading) return false
  if (!Array.isArray(S.bodyweight)) S.bodyweight = []
  const day = days(S).find(b => b?.d === undo.d)
  if (!day) {
    if (undo.day) {
      days(S).push(clone(undo.day))
      sortDays({ bodyweight: days(S) })
      return true
    }
    addWeighIn(S, { ...undo.reading, d: undo.d, t: Math.max(num(now), num(undo.reading.t) + 1) }, mode)
    return true
  }
  if (readingsOf(day).some(r => r.id === undo.reading.id)) return false
  const ins = toReadings(day, mode)
  const t = Math.max(num(now), stampOf(day) + 1, num(day.t) + 1)
  ins.push({ ...undo.reading, t })
  if (isMap(day.gone)) drop(day.gone, undo.reading.id)
  settleDay(day, mode, OWN)
  sortDays({ bodyweight: days(S) })
  return true
}

/**
 * Changes one reading: its weight, its time, its day. Moving it to another day takes it off the
 * first (as removeWeighIn) and adds it there under the same id. Returns the reading's day and id,
 * or null. Mutates S.
 */
export function editWeighIn(
  S: WeighInState | null | undefined,
  d: ISODate,
  id: string | number,
  { d: to = d, at, w }: { d?: ISODate; at?: string | null; w?: number | null } = {},
  now: Millis = Date.now(),
  mode: string = dailyModeOf(S)
): { d: ISODate; id: string } | null {
  const day = list(S?.bodyweight).find(b => b?.d === d)
  const old = day && readingsOf(day).find(r => r.id === String(id))
  if (!S || !day || !old) return null
  const next = { w: w ?? old.w, at: at !== undefined ? at : old.at }
  if (to !== d) {
    removeWeighIn(S, d, id, now, mode)
    const r = addWeighIn(S, { ...old, ...next, d: to, t: now, src: null, id: old.id }, mode)
    return r ? { d: to, id: r.id } : null
  }
  const r = toReadings(day, mode).find(x => x != null && String(x.id) === old.id)
  if (!r) return null
  r.w = round1(next.w)
  r.at = cleanTime(next.at)
  r.t = Math.max(num(now), stampOf(day) + 1)
  delete r.src
  delete r.sid
  settleDay(day, mode, OWN)
  return { d, id: String(r.id) }
}

/**
 * Two copies of one day, merged (lib/sync-merge.ts mergeBodyweight). Two days from before
 * (no readings) keep the old rule: the one edited later, a typed one over one read in. Otherwise
 * the readings of both, by id, each as edited last; the removals of both; nothing removed after
 * its last edit. Returns the merged day, or null when no reading is left.
 */
export function mergeDay(a: WeighInDay, b: WeighInDay, mode: string = 'first'): WeighInDay | null {
  if (!Array.isArray(a.ins) && !Array.isArray(b.ins)) {
    return !!a.src !== !!b.src ? (a.src ? b : a) : num(b.t) > num(a.t) ? b : a
  }
  const A = absorbLegacyEdit(clone(a), mode)
  const B = absorbLegacyEdit(clone(b), mode)
  const gone: Record<string, number> = {}
  for (const g of [A.gone, B.gone]) {
    if (isMap(g)) for (const [k, v] of Object.entries(g)) if (num(v) > num(gone[k])) gone[k] = num(v)
  }
  const by = new Map<string, Reading>()
  for (const r of [...readingsOf(A), ...readingsOf(B)]) {
    const cur = by.get(r.id)
    if (!cur || num(r.t) > num(cur.t)) by.set(r.id, r)
  }
  const base = num(B.t) > num(A.t) ? B : A
  const out: WeighInDay = { ...base, ins: [...by.values()], t: Math.max(num(A.t), num(B.t)) }
  delete out.gone
  if (Object.keys(gone).length) out.gone = gone
  return settleDay(out, mode)
}

/** The date and time to show for a reading: "07:12", or '' without a time. */
export const readingTime = (r: { at?: unknown } | null | undefined): string => cleanTime(r?.at) || ''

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
