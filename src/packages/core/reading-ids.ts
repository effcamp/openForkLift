// The fixed ids of weigh-ins (weigh-ins.ts) and measurements, for what a version up to v0.71 wrote, or a script writes.
//
// There a day was one record, named by its day and its last edit, and a reading's id was unique only within its day. Now
// each reading is a record. Its id is worked out from the day and the id it had there, and from nothing else, so that the
// phone and the server come to the same one without asking each other, whatever either of them edited since:
//
//   - '<day>.<id>' for a reading that had one;
//   - '<day>.0' for a day from before there were several, or its reading '0';
//   - '<day>.0-<t>' for those of a day that was left twice, with another weight or time: nothing says that they are the
//     same weigh-in, so both stay.
//
// A reading that says its own day (`d`) has its id already. A measurement keeps the name it had, now written in it.
import { numberOf } from './any-value.ts'
import type { ISODate } from './model.ts'

type Obj = Record<string, unknown>
const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number => numberOf(v) || 0
const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

/** The one value of a day from its readings, in the order of the day: the first, the average or the last. */
export function dailyValue(
  readings: readonly ({ w?: unknown } | null | undefined)[] | null | undefined,
  mode: string = 'first'
): number | null {
  const rs = (Array.isArray(readings) ? (readings as readonly ({ w?: unknown } | null)[]) : []).filter(
    r => numberOf(r?.w) > 0
  )
  const first = rs[0]
  const last = rs.at(-1)
  if (!first || !last) return null
  if (mode === 'last') return numberOf(last.w)
  if (mode === 'avg') return Math.round((rs.reduce((s, r) => s + numberOf(r?.w), 0) / rs.length) * 100) / 100
  return numberOf(first.w)
}

/** Whether every reading of this day has its fixed id. */
export const isFixed = (day: unknown): day is { d: ISODate; ins: { id: string; [key: string]: unknown }[] } =>
  isMap(day) &&
  Array.isArray(day.ins) &&
  day.ins.length > 0 &&
  !isMap(day.gone) &&
  (day.ins as unknown[]).every(r => isMap(r) && !!r.id && typeof r.id === 'string' && r.d === day.d)

/** A day as it was kept, by the name of its record. */
export interface OldDay {
  name: string
  day: unknown
}
/** A reading by its fixed id, and the record it was in. */
export interface FixedReading {
  id: string
  data: unknown
  from: string
}
export interface Fixed {
  readings: FixedReading[]
  /** Those that were deleted from a day that has others, and the plain name of a day whose readings each needed another. */
  gone: { id: string; from: string }[]
  /** What is left of a damaged day in which no reading can be read: the weight it says. */
  left: FixedReading[]
}

/** A correction by an app that knew no readings: the day's weight is not the one its readings give, and its time is later
    than theirs. It was the reading that the day's value came from which was corrected. */
function withDayEdit(day: Obj, readings: Obj[], mode: string): Obj[] {
  const stamps = [...readings.map(r => num(r.t)), ...(isMap(day.gone) ? Object.values(day.gone).map(num) : [])]
  const last = Math.max(0, ...stamps)
  const [w, t] = [numberOf(day.w), num(day.t)]
  if (t === last || !(w > 0)) return readings
  return correctDay(readings, w, { mode, t: Math.max(t, last + 1), src: day.src })
}
/** The readings of a day whose value is to be `w`: the one it is read from is corrected. */
export function correctDay(
  readings: Obj[],
  w: number,
  { mode, t, src }: { mode: string; t: number; src?: unknown }
): Obj[] {
  const inOrder = [...readings]
    .filter(r => numberOf(r.w) > 0)
    .sort((a, b) => (text(a.at) < text(b.at) ? -1 : text(a.at) > text(b.at) ? 1 : num(a.t) - num(b.t)))
  const pick = mode === 'last' ? inOrder.at(-1) : inOrder[0]
  if (!pick || dailyValue(inOrder, mode) === w) return readings
  const { src: _, ...rest } = pick
  return readings.map(r => (r === pick ? { ...rest, w: Math.round(w * 10) / 10, t, ...(src ? { src } : {}) } : r))
}

const ZERO = '0'
/** What of a day is worked out from its readings, or was. */
const OF_THE_DAY = new Set(['d', 'w', 't', 'src', 'ins', 'gone'])

/** One that says which day it is. */
const isDayOf = (v: unknown): v is Obj & { d: ISODate } => isMap(v) && typeof v.d === 'string' && !!v.d

interface Read {
  /** The id within the day; null where it has its fixed one. */
  rid: string | null
  data: Obj
  from: string
  d: ISODate
}
/** When each reading of a day was deleted, by any copy of the day: '<day>.<id>'. */
function goneIn(days: readonly OldDay[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const { day } of days)
    if (isDayOf(day) && isMap(day.gone))
      for (const [rid, at] of Object.entries(day.gone)) {
        const id = `${day.d}.${rid}`
        out.set(id, Math.max(num(at), out.get(id) ?? 0))
      }
  return out
}
/** The readings of a day as they were in it. */
function readIn({ name, day }: OldDay, mode: string, goneAt: ReadonlyMap<string, number>): Read[] {
  if (!isDayOf(day)) return []
  const { d } = day
  if (!Array.isArray(day.ins)) {
    // A reading by itself, or a day from before there were several. One without a weight had all of them deleted.
    if (typeof day.id === 'string' && day.id) return [{ rid: null, data: day, from: name, d }]
    const { ins: _, gone: __, ...data } = day
    return day.w == null ? [] : [{ rid: ZERO, data, from: name, d }]
  }
  const own = (day.ins as unknown[]).filter(isMap)
  // It says a weight and no reading, and none was deleted: that weight is one.
  if (!own.length && !isMap(day.gone) && numberOf(day.w) > 0) {
    const { ins: _, ...data } = day
    return [{ rid: ZERO, data, from: name, d }]
  }
  const isLive = (r: Obj, at: number) => r.d !== undefined || !(at > 0 && at >= num(r.t))
  const gone = isMap(day.gone) ? day.gone : {}
  const left = own.filter(r => isLive(r, num(gone[text(r.id)])))
  const more = Object.fromEntries(Object.entries(day).filter(([k]) => !OF_THE_DAY.has(k)))
  // Its weight is told by the readings it had itself. What another copy of the day says was deleted goes after that.
  const read = withDayEdit(day, left, mode).filter(r => isLive(r, goneAt.get(`${d}.${text(r.id)}`) ?? 0))
  return read.map((r, i) => ({
    rid: r.d === undefined ? text(r.id) || ZERO : null,
    data: i === 0 && r.d === undefined ? { ...more, ...r } : r,
    from: name,
    d
  }))
}

/** A day with something in it that is no reading, which only damage does. */
const isDamaged = (day: unknown): boolean =>
  isMap(day) && Array.isArray(day.ins) && !(day.ins as unknown[]).every(isMap)

/** Of two copies of one reading, the one edited later; of the same time the one that says more, so that every device takes
    the same. */
function laterOf(a: Read, b: Read): Read {
  const by = num(b.data.t) - num(a.data.t) || Object.keys(b.data).length - Object.keys(a.data).length
  if (by) return by > 0 ? b : a
  return JSON.stringify(b.data) > JSON.stringify(a.data) ? b : a
}

/** The readings of these days, each once and with its fixed id. */
export function fixReadings(days: readonly OldDay[], mode: string = 'first'): Fixed {
  const goneAt = goneIn(days)
  const damaged = new Set(days.filter(({ day }) => isDamaged(day)).map(({ name }) => name))
  const read = days.flatMap(day => readIn(day, mode, goneAt))
  const isLeft = (r: Read) => r.rid === ZERO && damaged.has(r.from)
  const all = read.filter(r => !isLeft(r))
  // The '0's of one day that differ are weigh-ins of their own.
  const zeros = new Map<string, Set<string>>()
  const says = (r: Read) => `${num(r.data.t)} ${numberOf(r.data.w)}`
  for (const r of all) if (r.rid === ZERO) zeros.set(r.d, (zeros.get(r.d) ?? new Set()).add(says(r)))
  const nameOf = (r: Read): string => {
    // One that lost its id is not to be told from another any more: it goes by its place (saved-data.ts sets it aside).
    if (r.rid === null) return text(r.data.id) || '#' + r.from
    const apart = r.rid === ZERO && (zeros.get(r.d)?.size ?? 0) > 1
    return `${r.d}.${r.rid}${apart ? '-' + num(r.data.t).toString(36) : ''}`
  }
  const out = new Map<string, Read>()
  const put = (id: string, r: Read, n = 1): void => {
    const name = n > 1 ? `${id}#${n}` : id
    const was = out.get(name)
    if (!was) out.set(name, r)
    // One moment and two weights, or two readings that say one fixed id: as good as two weigh-ins.
    else if (r.rid === null || (r.rid === ZERO && says(was) !== says(r))) put(id, r, n + 1)
    else out.set(name, laterOf(was, r))
  }
  for (const r of all) put(nameOf(r), r)
  const readings = [...out].map(([id, { data, d, from }]) => ({
    id,
    data: id.startsWith('#') || (data.id === id && data.d === d) ? data : { ...data, id, d },
    from
  }))
  // One that is no day, or has something in it that is no reading: all there is of it is handed on, to be set aside.
  const isBroken = (day: unknown) => !isDayOf(day) || isDamaged(day)
  const broken = days
    .filter(({ day }) => day != null && isBroken(day))
    .map(({ name, day }) => ({ id: name.startsWith('#') ? name : '#' + name, data: day, from: name }))
  const gone = days.flatMap(({ name, day }) =>
    !isMap(day) || !isMap(day.gone)
      ? []
      : Object.keys(day.gone).map(rid => ({ id: `${text(day.d)}.${rid}`, from: name }))
  )
  // A device that knew of one of them alone has it by the plain name.
  for (const r of all)
    if (r.rid === ZERO && (zeros.get(r.d)?.size ?? 0) > 1) gone.push({ id: `${r.d}.${ZERO}`, from: r.from })
  const left = read.filter(isLeft).map(({ data, d, from }) => {
    const id = `${d}.${ZERO}`
    return { id, data: { ...data, id, d }, from }
  })
  return {
    readings: [...readings, ...broken],
    gone: gone.filter(g => !out.has(g.id)),
    left: left.filter(r => !out.has(r.id))
  }
}

/** The name of a day's record, as the versions before named it: its day and time, and `#2` where that was there already. */
export function oldNames(list: readonly unknown[]): string[] {
  const seen = new Map<string, number>()
  return list.map((x, i) => {
    const id = !isMap(x)
      ? '#' + i
      : typeof x.id === 'string' && x.id
        ? x.id
        : typeof x.d === 'string'
          ? x.d + (x.t != null ? '|' + text(x.t) : '')
          : '#' + i
    const n = (seen.get(id) || 0) + 1
    seen.set(id, n)
    return n > 1 ? id + '#' + n : id
  })
}
/** Whether this is such a name, of a day that was a record. */
export const isOldName = (id: string): boolean => /^\d{4}-\d{2}-\d{2}(\|[^|]*)?(#\d+)?$/.test(id)

/** S.bodyweight as readings with their fixed ids. */
export const fixedIds = (days: readonly unknown[], mode?: string): FixedReading[] => {
  const names = oldNames(days)
  return fixReadings(
    days.map((day, i) => ({ name: names[i] ?? '', day })),
    mode
  ).readings
}

/** S.measurements with an id in each: the name its record had. The very same list when they have one. */
export function measurementsWithIds<T>(list: readonly T[]): readonly T[] {
  if (list.every(x => !isMap(x) || (typeof x.id === 'string' && x.id))) return list
  const names = oldNames(list)
  return list.map((x, i) => (isMap(x) && !(typeof x.id === 'string' && x.id) ? { ...x, id: names[i] } : x))
}
