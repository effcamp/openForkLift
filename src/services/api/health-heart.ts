/* The app's heart rate from the health records (docs/HEALTH_DATA.md, Heart rate zones): which app a day is read from,
   what was done in it, and its minutes in each zone. Zones and what a minute counts as are @forklift/core/heart-zones;
   the queries are in packages/db/health-read.ts, and nothing here asks the database. */
import type { HealthDayValue, HealthHeartDay, HealthSession } from '@forklift/db'
import { FORKLIFT } from '@forklift/db'
import { countZones, partOfExercise, type HeartDay, type HeartSpan, type ZoneLimits } from '@forklift/core/heart-zones'
import { DAY_MS, dayFrom, dayNumber } from '@forklift/core/time'
import { apart, exerciseName, round } from './health-days.ts'

/** One app for each day, never two together: of those that have it, the first in `order`. */
export function pickApp<T extends { origin: string; day: number }>(rows: readonly T[], order: readonly string[]): T[] {
  const rank = (r: T) => (order.includes(r.origin) ? order.indexOf(r.origin) : order.length)
  return [...Map.groupBy(rows, r => r.day).values()].map(list => list.reduce((a, b) => (rank(b) < rank(a) ? b : a)))
}

/** An app's zero is no heart rate, and must not hide what another one measured that day. */
const real = (rows: readonly HealthDayValue[]) => rows.filter(r => r.value > 0)
/** The middle one of the days' resting heart rates, or null without any. */
export function restingOf(rows: readonly HealthDayValue[], order: readonly string[]): number | null {
  const values = pickApp(real(rows), order)
    .map(r => r.value)
    .sort((a, b) => a - b)
  return values.length ? round(values[values.length >> 1] as number) : null
}

/** Each day's resting heart rate, the oldest first, and which app said so. Lists beside each other: it is years of them. */
export function restingDays(rows: readonly HealthDayValue[], order: readonly string[]) {
  const days = pickApp(real(rows), order).sort((a, b) => a.day - b.day)
  const apps = [...new Set(days.map(r => r.origin))]
  return {
    apps,
    day: days.map(r => dayFrom(r.day)),
    bpm: days.map(r => round(r.value)),
    /** For each day, which of `apps`. */
    app: days.map(r => apps.indexOf(r.origin))
  }
}

/** Workouts another app saved. ForkLift's own are in the profile, as they are now. */
const others = (sessions: readonly HealthSession[]) => sessions.filter(s => s.origin !== FORKLIFT)
const spanOf = (s: HealthSession): HeartSpan => ({
  part: partOfExercise(s.data.exerciseType),
  start: s.start,
  end: s.end,
  name: typeof s.data.title === 'string' && s.data.title ? s.data.title : exerciseName(s.data.exerciseType)
})

/** The days with their minutes in each zone. */
export function heartDays(
  rows: readonly HealthHeartDay[],
  sessions: readonly HealthSession[],
  logged: readonly HeartSpan[],
  limits: ZoneLimits
): HeartDay[] {
  const all = [...logged, ...others(sessions).map(spanOf)]
  return [...rows]
    .sort((a, b) => a.day - b.day)
    .map(r => {
      const [from, to] = [(r.minutes[0] ?? 0) * 60_000, ((r.minutes.at(-1) ?? 0) + 1) * 60_000]
      const spans = all.filter(s => s.start < to && s.end > from)
      return { day: dayFrom(r.day), measured: r.measured, minutes: countZones(r.minutes, r.bpm, spans, limits) }
    })
}

/** Something to mark in the graph of a day. */
export interface HeartMark {
  part: HeartSpan['part'] | 'sleep'
  start: number
  end: number
  name: string
}
/** One day by the minute. */
export interface HeartDayAnswer {
  day: string
  /** The app its readings are from, or null without any. */
  app: string | null
  /** Where the day begins and ends, ms since 1970, by the clocks where it was spent. */
  start: number
  end: number
  /** Seconds east of UTC, and from when: more than one when the clocks changed that day. */
  zones: { from: number; offset: number }[]
  measured: number
  lowest: number | null
  highest: number | null
  /** The minutes with a reading, since 1970, and the average of each in whole beats, as they are counted (zoneAt). */
  minutes: number[]
  bpm: number[]
  /** What was logged here or saved by another app, for the count and the marks. */
  spans: HeartSpan[]
  marks: HeartMark[]
}
interface Ranked {
  rows: readonly HealthSession[]
  order: readonly string[]
}
/** The same one from two apps only once. */
const once = ({ rows, order }: Ranked) => {
  const rank = (s: HealthSession) => (order.includes(s.origin) ? order.indexOf(s.origin) : order.length)
  return apart([...rows].sort((a, b) => rank(a) - rank(b) || a.start - b.start))
}

interface DayAsked {
  date: string
  /** Seconds east of UTC in the profile's zone: at the day's two midnights, and at any other time. */
  zone: { start: number; end: number; at: (ms: number) => number }
  found: HealthHeartDay | null
  sleep: Ranked
  workouts: Ranked
  logged: readonly HeartSpan[]
}
/** Where the day begins and ends, and its clocks. */
function clocksOf({ date, zone, found }: DayAsked): Pick<HeartDayAnswer, 'start' | 'end' | 'zones'> {
  const minutes = found?.minutes ?? []
  const at = found?.zones ?? []
  const zones = at.flatMap((offset, i) =>
    i > 0 && at[i - 1] === offset ? [] : [{ from: (minutes[i] as number) * 60_000, offset }]
  )
  const midnight = dayNumber(date) * DAY_MS
  // The readings say where the day was spent. When that is where the profile is, the clocks may still have changed
  // before the first or after the last of them.
  const home = (z: { offset: number } | undefined, minute: number | undefined) =>
    !z || minute === undefined || zone.at(minute * 60_000) === z.offset
  const [first, last] = [zones[0], zones.at(-1)]
  const from = home(first, minutes[0]) ? zone.start : (first?.offset ?? 0)
  const start = midnight - from * 1000
  const end = midnight + DAY_MS - (home(last, minutes.at(-1)) ? zone.end : (last?.offset ?? 0)) * 1000
  if (from !== first?.offset) zones.unshift({ from: start, offset: from })
  return { start, end, zones }
}
export function heartDay(a: DayAsked): HeartDayAnswer {
  const { found } = a
  const { start, end, zones } = clocksOf(a)
  const inDay = (s: { start: number; end: number }) => s.start < end && s.end > start
  const logged = a.logged.filter(inDay)
  const watched = once({ rows: others(a.workouts.rows), order: a.workouts.order })
    .filter(inDay)
    .map(spanOf)
  // A watch's own session beside a workout logged here is the same one.
  const done = apart([...logged, ...watched]).map(s => ({
    part: s.part,
    start: s.start,
    end: s.end,
    name: s.name ?? ''
  }))
  const slept = once(a.sleep)
    .filter(inDay)
    .map(s => ({ part: 'sleep' as const, start: s.start, end: s.end, name: '' }))
  return {
    day: a.date,
    app: found?.origin ?? null,
    start,
    end,
    zones,
    measured: found?.measured ?? 0,
    lowest: found ? round(found.min) : null,
    highest: found ? round(found.max) : null,
    minutes: found?.minutes ?? [],
    bpm: (found?.bpm ?? []).map(Math.round),
    spans: [...logged, ...others(a.workouts.rows).filter(inDay).map(spanOf)],
    marks: [...done, ...slept].sort((x, y) => x.start - y.start)
  }
}
