/* Heart rate zones and the minutes in them (issue #603, docs/HEALTH_DATA.md "Heart rate zones"): the one place that says
   where a zone begins, what a minute counts as and which part of the day it belongs to, for the app and the server.

   Health Connect has readings and no zones, so ForkLift has its own three: moderate, vigorous and peak. What lies under
   them is most of every day and says nothing, so it has no name and no minutes here.

   A minute counts by the average of its readings, one without a reading is unknown, and nothing is filled in. Lifting
   raises the heart rate more than the same effort in cardio does, so its minutes are never added to the others. */
import type { Entry, ISODate, Millis, State } from './model.ts'
import { addDays, addMonths, DAY_MS, daysBetween, startOfWeek } from './time.ts'
import { hasCompletedWork, modeForEntry } from './workout-model.ts'

/** The zones, the lowest first; everywhere below a list of three is in this order. */
export const HEART_ZONES = ['moderate', 'vigorous', 'peak'] as const
export type HeartZone = (typeof HEART_ZONES)[number]
export type Three = [number, number, number]
/** From how many beats a minute each zone begins. */
export type ZoneLimits = Three

/** What the profile says of them (`heartZones`): the limits themselves, or the highest heart rate they are worked out with. */
export type ZoneSetting = NonNullable<State['heartZones']>

export const LIMIT_MIN = 40
export const LIMIT_MAX = 230
// How far each zone begins from the resting up to the highest heart rate (the heart rate reserve).
const RESERVE: Three = [0.4, 0.6, 0.85]
// Closer together than this, one of the two is wrong.
const LEAST_RESERVE = 40

const isBeat = (v: unknown): v is number => Number.isInteger(v) && Number(v) >= LIMIT_MIN && Number(v) <= LIMIT_MAX
/** Three whole limits, each above the one before. */
export const isLimits = (v: unknown): v is ZoneLimits =>
  Array.isArray(v) && v.length === 3 && v.every((n, i) => isBeat(n) && (i === 0 || n > Number(v[i - 1])))

/** The highest heart rate at an age, by the usual rule of thumb, which is ten beats off for many. */
export const highestAt = (age: number): number => 220 - age

/** The limits between a resting and a highest heart rate, or null when the two make no sense together. */
export function limitsBetween(resting: number, highest: number): ZoneLimits | null {
  if (highest - resting < LEAST_RESERVE) return null
  const limits = RESERVE.map(part => Math.round(resting + part * (highest - resting)))
  return isLimits(limits) ? limits : null
}

export interface ZonesFound {
  /** Null when something they need is missing. */
  limits: ZoneLimits | null
  typed: boolean
  /** What they were worked out from, as far as it is known. */
  resting: number | null
  highest: number | null
  /** The highest is typed, not worked out from the age. */
  highestTyped: boolean
}
/**
 * The limits that count: the typed ones, or worked out from the resting heart rate and the highest, which comes from the
 * age unless it is typed. Nothing is guessed: without an age or a resting heart rate there are none.
 */
export function zonesFor(
  setting: unknown,
  { birthYear, year, resting }: { birthYear?: unknown; year: number; resting: number | null | undefined }
): ZonesFound {
  const said = (setting && typeof setting === 'object' ? setting : {}) as { limits?: unknown; highest?: unknown }
  const age = year - Number(birthYear)
  const highestTyped = isBeat(said.highest)
  const highest = isBeat(said.highest)
    ? said.highest
    : Number(birthYear) > 0 && age > 0 && age < 120
      ? highestAt(age)
      : null
  const rest = resting != null && resting > 0 ? Math.round(resting) : null
  const about = { resting: rest, highest, highestTyped }
  if (isLimits(said.limits)) return { limits: said.limits, typed: true, ...about }
  return { limits: rest !== null && highest !== null ? limitsBetween(rest, highest) : null, typed: false, ...about }
}

/** The zone of an average, 0 to 2, or -1 below them. It counts as it is written, in whole beats. */
export function zoneAt(bpm: number, limits: ZoneLimits): number {
  const beats = Math.round(bpm)
  return beats >= limits[2] ? 2 : beats >= limits[1] ? 1 : beats >= limits[0] ? 0 : -1
}

/* --------------------------------------------------------------------- the line of a workout ---- */

/** The longest stretch a line is drawn over. A workout longer than this was forgotten, or has a wrong time. */
export const LINE_MOST_MS = DAY_MS
const LINE_STEPS_S = [10, 20, 30, 60, 120, 300]
const LINE_POINTS = 600
/** How long one point of the line is: ten seconds, so that a set shows, and more for a long stretch. */
export function lineStep(ms: number): Millis {
  return 1000 * (LINE_STEPS_S.find(s => ms / 1000 / s <= LINE_POINTS) ?? 300)
}
/** The readings of one step. */
export interface HeartStep {
  /** When it begins. */
  at: Millis
  average: number
  max: number
  count: number
}
/** Heart rate over a short stretch. A step without a reading is not in it. */
export interface HeartLine {
  step: Millis
  at: Millis[]
  /** Whole beats. */
  bpm: number[]
  /** Of all readings, null without any. */
  average: number | null
  highest: number | null
}
export function heartLine(step: Millis, rows: readonly HeartStep[]): HeartLine {
  const count = rows.reduce((n, r) => n + r.count, 0)
  return {
    step,
    at: rows.map(r => r.at),
    bpm: rows.map(r => Math.round(r.average)),
    average: count ? Math.round(rows.reduce((n, r) => n + r.average * r.count, 0) / count) : null,
    highest: count ? Math.round(rows.reduce((n, r) => Math.max(n, r.max), 0)) : null
  }
}
/** Readings ([ms, bpm], oldest first) by the step, as the server has them (packages/db/health-read.ts healthSamples). */
export function stepsOf(readings: readonly (readonly [Millis, number])[], step: Millis): HeartStep[] {
  const out: (HeartStep & { total: number })[] = []
  for (const [t, bpm] of readings) {
    const at = Math.floor(t / step) * step
    let row = out.at(-1)
    if (row?.at !== at) out.push((row = { at, average: 0, max: 0, count: 0, total: 0 }))
    row.count++
    row.total += bpm
    row.average = row.total / row.count
    row.max = Math.max(row.max, bpm)
  }
  return out.map(({ total: _, ...row }) => row)
}

/* ---------------------------------------------------------------- what the day was made of ---- */

/** Which minutes are counted together. */
export const HEART_PARTS = ['lifting', 'activity', 'rest'] as const
export type HeartPart = (typeof HEART_PARTS)[number]
/** A stretch of a day in which something was done. */
export interface HeartSpan {
  part: 'lifting' | 'activity'
  start: Millis
  end: Millis
  name?: string
}
export type ZoneMinutes = Record<HeartPart, Three>
export const noMinutes = (): ZoneMinutes => ({ lifting: [0, 0, 0], activity: [0, 0, 0], rest: [0, 0, 0] })

const MINUTE = 60_000
const time = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const isCardioWork = (e: Entry) => modeForEntry(e) === 'cardio'

type Raw = Record<string, unknown>
const nameOf = (...names: unknown[]): { name?: string } => {
  const name = names.find(n => typeof n === 'string' && n)
  return name ? { name: name as string } : {}
}
/** When a workout began and ended by the clock, its pauses in it, or null when it does not say. */
export function workoutTimes(
  w: { start?: unknown; end?: unknown; pausedMs?: unknown } | null | undefined
): { start: Millis; end: Millis } | null {
  if (!w || !(time(w.start) > 0)) return null
  // Resuming moves a workout's start on by the pause: it began that much earlier (workout-pause.ts).
  const start = time(w.start) - Math.max(0, time(w.pausedMs))
  const end = time(w.end)
  return end > start ? { start, end } : null
}
/** A workout with a start and an end. It is lifting unless all that was done in it is cardio. */
function workoutSpan(w: Raw | null): HeartSpan | null {
  const times = workoutTimes(w)
  if (!w || !times) return null
  const done = (Array.isArray(w.entries) ? (w.entries as (Entry | null)[]) : []).filter(
    (e): e is Entry => !!e && (e.sets ?? []).some(hasCompletedWork)
  )
  return { part: done.length > 0 && done.every(isCardioWork) ? 'activity' : 'lifting', ...times, ...nameOf(w.name) }
}
/** An activity that says when it was. Without a day it is a removed one, or a walk that was refused. */
function activitySpan(a: Raw | null): HeartSpan | null {
  if (!a || typeof a.d !== 'string') return null
  const [start, min] = [time(a.at), time(a.min)]
  if (!(start > 0) || !(min > 0)) return null
  return { part: 'activity', start, end: start + min * MINUTE, ...nameOf(a.title, a.sport) }
}
/** What was logged here, as stretches of time. What does not say when it was has no time to count. */
export function loggedSpans(S: { workouts?: unknown; activities?: unknown }): HeartSpan[] {
  const workouts = Array.isArray(S.workouts) ? (S.workouts as (Raw | null)[]) : []
  const activities = S.activities && typeof S.activities === 'object' ? Object.values(S.activities) : []
  return [...workouts.map(workoutSpan), ...(activities as (Raw | null)[]).map(activitySpan)]
    .filter(s => s !== null)
    .sort((a, b) => a.start - b.start)
}

/** Health Connect's kinds of exercise that are lifting: calisthenics, strength training and weightlifting. */
const LIFTING_TYPES = new Set([13, 70, 81])
export const partOfExercise = (type: unknown): HeartSpan['part'] =>
  LIFTING_TYPES.has(Number(type)) ? 'lifting' : 'activity'

/**
 * The minutes in each zone, by what was done in them. `minutes` are whole minutes since 1970 and `bpm` the average of
 * each. A minute is counted once: as lifting when anything says so, also when a watch has its own session for the
 * same time, else as an activity, else as the rest of the day.
 */
export function countZones(
  minutes: readonly number[],
  bpm: readonly number[],
  spans: readonly HeartSpan[],
  limits: ZoneLimits
): ZoneMinutes {
  const out = noMinutes()
  minutes.forEach((m, i) => {
    const zone = zoneAt(bpm[i] ?? 0, limits)
    if (zone < 0) return
    const middle = m * MINUTE + MINUTE / 2
    let part: HeartPart = 'rest'
    for (const s of spans) {
      if (middle < s.start || middle >= s.end) continue
      part = s.part
      if (part === 'lifting') break
    }
    out[part][zone as 0 | 1 | 2]++
  })
  return out
}

/* ------------------------------------------------------------------------- resting, over months ---- */

/** The resting heart rate of one day as an app gave it. A day without one is left out, not filled in. */
export interface RestingDay {
  day: ISODate
  bpm: number
  /** Which app it is from. */
  app: number
}
export interface RestingPoint extends RestingDay {
  /** The average of this app's days in the week up to this one, or null when there are too few of them. */
  line: number | null
  /** Whether the line begins anew here: since its last point more than RESTING_GAP days in a row were not measured. */
  hole: boolean
}
/** Seven days, so that every weekday is in it once, and at least three of them, or it would be the wobble of one night. */
export const RESTING_WEEK = 7
export const RESTING_LEAST = 3
/** A weekend and a day without the watch are joined; more is unknown. */
export const RESTING_GAP = 3

/** The days with the line through them, the oldest first. Two apps work it out in ways of their own, so none of their
    days are averaged together: each has its own line. */
export function restingLine(days: readonly RestingDay[]): RestingPoint[] {
  const apps = new Map<number, { week: RestingDay[]; begun: boolean; hole: boolean }>()
  return [...days]
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map(d => {
      const own = apps.get(d.app) ?? { week: [], begun: false, hole: false }
      apps.set(d.app, own)
      const last = own.week.at(-1)
      if (own.begun && last && daysBetween(last.day, d.day) > RESTING_GAP + 1) own.hole = true
      own.week = [...own.week.filter(x => x.day > addDays(d.day, -RESTING_WEEK)), d]
      if (own.week.length < RESTING_LEAST) return { ...d, line: null, hole: false }
      const { hole } = own
      own.begun = true
      own.hole = false
      return { ...d, line: own.week.reduce((n, x) => n + x.bpm, 0) / own.week.length, hole }
    })
}

/* --------------------------------------------------------------------------- weeks and months ---- */

/** A day as the server counts it. A day without any reading is left out, not 0. */
export interface HeartDay {
  day: ISODate
  /** Minutes with a reading. */
  measured: number
  minutes: ZoneMinutes
}
export type PeriodKind = 'week' | 'month'
export interface HeartPeriod {
  from: ISODate
  /** The last day, included. */
  to: ISODate
  days: HeartDay[]
  minutes: ZoneMinutes
  measured: number
  /** How many minutes there could be readings of (HeartReach). */
  possible: number
}

export const totalOf = (t: Three): number => t[0] + t[1] + t[2]
export function addUp(days: readonly HeartDay[]): ZoneMinutes {
  const out = noMinutes()
  for (const d of days)
    for (const part of HEART_PARTS) out[part] = out[part].map((n, i) => n + (d.minutes[part][i] ?? 0)) as Three
  return out
}

/** What there can be readings of: from the first day with any up to when the phone last sent them. */
export interface HeartReach {
  first: ISODate
  last: ISODate
  /** The minutes of the last day until then. */
  minutes: number
}
const minutesIn = (from: ISODate, to: ISODate, { first, last, minutes }: HeartReach): number => {
  const a = from > first ? from : first
  const b = to < last ? to : last
  return a > b ? 0 : daysBetween(a, b) * 1440 + (b === last ? minutes : 1440)
}

/** The last `count` weeks or months up to `today`, the oldest first, each the sum of its days. */
export function heartPeriods(
  days: readonly HeartDay[],
  kind: PeriodKind,
  { today, weekStart, count, reach }: { today: ISODate; weekStart: number; count: number; reach: HeartReach }
): HeartPeriod[] {
  const begin = kind === 'week' ? startOfWeek(today, weekStart) : today.slice(0, 7) + '-01'
  return Array.from({ length: count }, (_, i) => {
    const back = i - count + 1
    const from = kind === 'week' ? addDays(begin, back * 7) : addMonths(begin, back)
    const to = addDays(kind === 'week' ? addDays(from, 7) : addMonths(from, 1), -1)
    const own = days.filter(d => d.day >= from && d.day <= to)
    return {
      from,
      to,
      days: own,
      minutes: addUp(own),
      measured: own.reduce((n, d) => n + d.measured, 0),
      possible: minutesIn(from, to, reach)
    }
  })
}
