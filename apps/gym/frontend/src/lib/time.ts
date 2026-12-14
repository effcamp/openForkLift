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
// stripping: no Vite-only imports here). Android WebViews have it from Chrome 144; main.jsx installs
// temporal-polyfill first where it is missing. Every function takes the zone as an argument that
// defaults to the device's (or the process's) own, so a server can pass the profile's `S.tz`.

import type { ISODate, Millis, Weekday } from '../types/model.ts'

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

/** The day `n` calendar days after `day` (before, for a negative `n`). */
export const addDays = (day: ISODate, n: number): ISODate => plain(day).add({ days: n }).toString()

/** Calendar days from `from` to `to`: 1 for tomorrow, -1 for yesterday, whatever the zone or DST. */
export const daysBetween = (from: ISODate, to: ISODate): number =>
  plain(from).until(plain(to), { largestUnit: 'days' }).days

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

/** The instant a calendar day starts in a zone (not always 00:00: a few zones skip midnight). */
export const startOfDay = (day: ISODate, tz: string = zoneHere()): Millis =>
  plain(day).toZonedDateTime({ timeZone: tz }).epochMilliseconds

/** How many hours a calendar day lasts in a zone: 24, or 23 and 25 around DST (23.5 in Lord Howe). */
export const hoursInDay = (day: ISODate, tz: string = zoneHere()): number =>
  plain(day).toZonedDateTime({ timeZone: tz }).hoursInDay
