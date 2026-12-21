// Calendar days, wall-clock times and instants, in one place, on Temporal (issue #92).
//
// The rules (CLAUDE.md, *Dates and times*):
// - An instant is epoch milliseconds (or `timestamptz`). A calendar day is 'YYYY-MM-DD', decided once,
//   on the device, when the thing is logged, and never re-derived from an instant later.
// - A wall-clock time is 'HH:MM' plus the IANA zone it is meant in.
// - Day arithmetic is calendar arithmetic (PlainDate), never ± 86 400 000 ms: days have 23 or 25 hours
//   around a DST change.
//
// Temporal is built into Node 26, so the API and the MCP server load this file as it is (type
// stripping: no Vite-only imports here). Android WebViews have it from Chrome 144; main.ts installs
// temporal-polyfill first where it is missing. Every function takes the zone as an argument that
// defaults to the device's (or the process's) own, so a server can pass the profile's `S.tz`.

import type { ISODate, Millis, Weekday } from './model.ts'

/** 'HH:MM', 24-hour. */
export type ClockTime = string

/** The zone this device (or process) is in, e.g. 'America/Halifax'. */
export const zoneHere = (): string => Temporal.Now.timeZoneId()

const DAY = /^\d{4}-\d{2}-\d{2}$/
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/

/** A real calendar day in 'YYYY-MM-DD' form: '2026-02-30' and '2026-2-3' are not. */
export function isDay(value: unknown): boolean {
  if (typeof value !== 'string' || !DAY.test(value)) return false
  try {
    Temporal.PlainDate.from(value, { overflow: 'reject' })
    return true
  } catch {
    return false
  }
}

/**
 * Whether a number is an instant Temporal can read: finite and within ±8.64e15 ms (Date's range).
 * A bad timestamp (seconds read as nanoseconds, say) fails this instead of throwing in dayOf.
 */
export const isInstant = (ms: unknown): ms is Millis =>
  typeof ms === 'number' && Number.isFinite(ms) && Math.abs(ms) <= 8.64e15

/** A wall-clock time in 'HH:MM' form, 00:00 to 23:59. */
export const isClock = (value: unknown): boolean => typeof value === 'string' && CLOCK.test(value)

/**
 * 24 hours in ms: a span of time (how long something is kept, how far back from now a chart reaches),
 * never the step from one calendar day to the next, which is addDays.
 */
export const DAY_MS = 86_400_000

const plain = (day: ISODate): Temporal.PlainDate => Temporal.PlainDate.from(day, { overflow: 'reject' })

// Temporal takes whole milliseconds only; Date took any number (an average of two instants, say).
const instant = (ms: Millis): Temporal.Instant => Temporal.Instant.fromEpochMilliseconds(Math.floor(ms))

/** The calendar day an instant falls on in a zone. */
export const dayOf = (ms: Millis, tz: string = zoneHere()): ISODate =>
  instant(ms).toZonedDateTimeISO(tz).toPlainDate().toString()

/**
 * Today's calendar day in a zone (the device's by default). "Now" is Date.now(), not Temporal.Now,
 * so a test's fake clock (vi.setSystemTime) moves it too.
 */
export const today = (tz: string = zoneHere()): ISODate => dayOf(Date.now(), tz)

/** The wall-clock time ('HH:MM') of an instant in a zone. */
export function clockOf(ms: Millis, tz: string = zoneHere()): ClockTime {
  const t = instant(ms).toZonedDateTimeISO(tz)
  return String(t.hour).padStart(2, '0') + ':' + String(t.minute).padStart(2, '0')
}

/** How far a zone's clocks are from UTC at an instant, as '-04:00': tells apart the two 01:30s of a fall-back night. */
export const offsetOf = (ms: Millis, tz: string = zoneHere()): string => instant(ms).toZonedDateTimeISO(tz).offset

/** The day `n` calendar days after `day` (before, for a negative `n`). */
export const addDays = (day: ISODate, n: number): ISODate => plain(day).add({ days: n }).toString()

/** Calendar days from `from` to `to`: 1 for tomorrow, -1 for yesterday, whatever the zone or DST. */
export const daysBetween = (from: ISODate, to: ISODate): number =>
  plain(from).until(plain(to), { largestUnit: 'days' }).days

/** Every day from `from` to `to`, both included; none when `to` is the earlier one. */
export const eachDay = (from: ISODate, to: ISODate): ISODate[] =>
  // Counted, not compared: past 9999-12-31 a day is written '+010000-01-01', which sorts first.
  Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i))

/** Days from 1970-01-01 to `day`, by the calendar: a day as a number, for a line through days or a rotation. */
export const dayNumber = (day: ISODate): number => daysBetween('1970-01-01', day)

/** The same day `n` months later (earlier, for a negative `n`), or that month's last day when it is shorter. */
export const addMonths = (day: ISODate, n: number): ISODate => plain(day).add({ months: n }).toString()

/** How many days the month of `day` has. */
export const daysInMonth = (day: ISODate): number => plain(day).daysInMonth

/** The ISO week of a day, '2026-W41': weeks start on Monday, and the first one holds the year's first Thursday. */
export function isoWeek(day: ISODate): string {
  const d = plain(day)
  return `${d.yearOfWeek}-W${String(d.weekOfYear).padStart(2, '0')}`
}

/** The weekday of a calendar day, numbered as Date#getDay does: 0 is Sunday, 6 Saturday. */
export const weekdayOf = (day: ISODate): Weekday => (plain(day).dayOfWeek % 7) as Weekday

/** The first day of the week holding `day`, for weeks that start on `weekStart` (1 Monday, 0 Sunday). */
export function startOfWeek(day: ISODate, weekStart: number = 1): ISODate {
  const back = (weekdayOf(day) - weekStart + 7) % 7
  return addDays(day, -back)
}

/**
 * The instant a wall-clock time happens on a day in a zone. A time that a spring-forward skips
 * (02:30 on the night the clocks go from 02:00 to 03:00) happens as soon as the day resumes, at
 * 03:30, the way a phone alarm does; a time that a fall-back repeats happens the first time.
 */
export function instantAt(day: ISODate, clock: ClockTime, tz: string = zoneHere()): Millis {
  const match = CLOCK.exec(clock)
  if (!match) throw new RangeError('not a wall-clock time: ' + clock)
  const time = new Temporal.PlainTime(Number(match[1]), Number(match[2]))
  return plain(day).toZonedDateTime({ timeZone: tz, plainTime: time }).epochMilliseconds
}

/** Noon of a day in a zone: where something that has a day but no time sits on a time line. */
export function noonOf(day: ISODate, tz: string = zoneHere()): Millis {
  // Remembered: charts and imported history without times ask for the same days on every render.
  const key = day + tz
  let at = noons.get(key)
  if (at === undefined) {
    if (noons.size >= 20000) noons.clear()
    noons.set(key, (at = instantAt(day, '12:00', tz)))
  }
  return at
}
const noons = new Map<string, Millis>()

/** The instant a day begins in a zone: 00:00, or the first minute there is when the clocks skip it. */
export const startOfDay = (day: ISODate, tz: string = zoneHere()): Millis => instantAt(day, '00:00', tz)

/** An instant as ISO 8601 in a zone (or at an offset such as '-03:00'), its offset included: '2026-07-01T23:41:00-03:00'. */
export const isoAt = (ms: Millis, tz: string = zoneHere()): string =>
  instant(ms).toZonedDateTimeISO(tz).toString({ timeZoneName: 'never' })

/** The day `n` days after 1970-01-01: dayNumber the other way round. */
export const dayFrom = (n: number): ISODate => addDays('1970-01-01', n)

/** The instant an ISO 8601 date and time names; one without an offset is wall-clock time in `tz`. Null for anything else. */
export function parseInstant(text: string, tz: string = zoneHere()): Millis | null {
  if (!/^\d{4}-\d{2}-\d{2}T[\dZz:.+-]+$/.test(text)) return null
  try {
    return /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(text)
      ? Temporal.Instant.from(text).epochMilliseconds
      : Temporal.PlainDateTime.from(text, { overflow: 'reject' }).toZonedDateTime(tz).epochMilliseconds
  } catch {
    return null
  }
}
