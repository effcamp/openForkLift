/* One row per calendar day from the health records (docs/HEALTH_DATA.md, Daily numbers): which app a number
   is taken from, what a night is, which workouts are the same one. The queries are in
   packages/db/health-read.ts; nothing here asks the database.

   A number that nobody measured is left out of the row, never 0. */
import { EXERCISE_TYPES, FORKLIFT, SLEEP_STAGES } from '@forklift/db'
import type { HealthDayValue, HealthMetric, HealthSession } from '@forklift/db'
import { DAY_MS, dayFrom, dayNumber, isoAt } from '@forklift/core/time'

const metric = <N extends string>(name: N, type: string, path: string, digits: number) => ({
  metric: name,
  type,
  path: path.split('.'),
  digits
})
/** Added up over the day. */
export const SUMS = [
  metric('distanceMeters', 'Distance', 'meters', 0),
  metric('floors', 'FloorsClimbed', 'floors', 1),
  metric('elevationMeters', 'ElevationGained', 'meters', 1),
  metric('wheelchairPushes', 'WheelchairPushes', 'count', 0),
  metric('activeKcal', 'ActiveCaloriesBurned', 'kcal', 0),
  metric('totalKcal', 'TotalCaloriesBurned', 'kcal', 0),
  metric('hydrationLiters', 'Hydration', 'liters', 2),
  metric('foodKcal', 'Nutrition', 'kcal', 0),
  metric('foodProteinGrams', 'Nutrition', 'grams.protein', 1),
  metric('foodCarbsGrams', 'Nutrition', 'grams.totalCarbohydrate', 1),
  metric('foodFatGrams', 'Nutrition', 'grams.totalFat', 1)
] as const
/** The day's average. */
export const AVERAGES = [
  metric('restingHeartRateBpm', 'RestingHeartRate', 'bpm', 1),
  metric('hrvRmssdMs', 'HeartRateVariabilityRmssd', 'rmssdMs', 1),
  metric('oxygenSaturationPercent', 'OxygenSaturation', 'percent', 1),
  metric('breathsPerMinute', 'RespiratoryRate', 'breathsPerMinute', 1),
  metric('bodyTemperatureCelsius', 'BodyTemperature', 'celsius', 2),
  metric('vo2MaxMlPerMinutePerKg', 'Vo2Max', 'mlPerMinutePerKg', 1),
  metric('systolicMmHg', 'BloodPressure', 'systolicMmHg', 0),
  metric('diastolicMmHg', 'BloodPressure', 'diastolicMmHg', 0),
  metric('bloodGlucoseMmolPerLiter', 'BloodGlucose', 'mmolPerLiter', 1)
] as const
/** The day's first reading: on the scale that is the morning one. */
export const FIRSTS = [
  metric('weightKg', 'Weight', 'kg', 2),
  metric('bodyFatPercent', 'BodyFat', 'percent', 1),
  metric('leanMassKg', 'LeanBodyMass', 'kg', 2),
  metric('boneMassKg', 'BoneMass', 'kg', 2),
  metric('bodyWaterKg', 'BodyWaterMass', 'kg', 2),
  metric('basalKcalPerDay', 'BasalMetabolicRate', 'kcalPerDay', 0),
  metric('heightMeters', 'Height', 'meters', 3)
] as const
/** The hours of nightHeartRateBpm: 01:00 up to 05:00. */
export const NIGHT_HOURS: [number, number] = [1, 4]
// What ForkLift writes to Health Connect that says what somebody did. The rest of it, the energy of a workout, is
// worked out by ForkLift itself: not a measurement, so it is read only when somebody asks for ForkLift by name.
const LOGS = new Set(['ExerciseSession', 'Nutrition', 'Hydration'])
/* The weight and what a scale measures with it are in ForkLift's own log (packages/db/body.ts), from whatever source: the
   app's scale, openScale's history, the hub or by hand. Where the log has a day, that day is read from there. */
const LOGGED = {
  fat: 'bodyFatPercent',
  lean: 'leanMassKg',
  bone: 'boneMassKg',
  water: 'bodyWaterKg',
  bmr: 'basalKcalPerDay'
}
export const LOGGED_KINDS = Object.keys(LOGGED) as (keyof typeof LOGGED)[]
type Reading = HealthDayValue & { first: number }
/** What the log says of some days, as readings of ForkLift. */
export function loggedReadings(
  weights: readonly { date: string; weightKg: number }[],
  body: readonly { date: string; kind: string; value: number }[]
): Reading[] {
  const typeOf = new Map<string, string>(FIRSTS.map(m => [m.metric, m.type]))
  const reading = (date: string, name: string, value: number): Reading[] => {
    const type = typeOf.get(name)
    return type ? [{ origin: FORKLIFT, type, metric: name, day: dayNumber(date), value, first: value }] : []
  }
  return [
    ...weights.flatMap(w => reading(w.date, 'weightKg', w.weightKg)),
    ...body.flatMap(b => reading(b.date, (LOGGED as Record<string, string>)[b.kind] ?? '', b.value))
  ]
}
/** The hub's readings with the log's, which goes first unless `app` asks for another one. */
export function withLog<T extends { readings: readonly Reading[]; apps: ReadonlyMap<string, readonly string[]> }>(
  found: T,
  logged: readonly Reading[],
  app?: string
): T {
  const types = new Set(logged.map(r => r.type))
  // Two of ForkLift, should it have written one to the hub as well: the log is what it goes by.
  const hub = found.readings.filter(r => r.origin !== FORKLIFT || !types.has(r.type))
  const apps = new Map(found.apps)
  for (const t of types) apps.set(t, preferring([FORKLIFT, ...(apps.get(t) ?? [])], app))
  return { ...found, readings: [...logged, ...hub], apps }
}
/** The rows without ForkLift's own estimates, unless `app` asks for them. */
export const measured = <T extends { type: string; origin: string }>(rows: readonly T[], app?: string): T[] =>
  rows.filter(r => r.origin !== FORKLIFT || LOGS.has(r.type) || app === FORKLIFT)
/** The apps in the order to read them, the one asked for first. */
export const preferring = (order: readonly string[], app?: string): string[] =>
  app === undefined ? [...order] : [app, ...order.filter(a => a !== app)]
export const asked = (list: readonly (HealthMetric & { digits: number })[]): HealthMetric[] =>
  list.map(({ metric: name, type, path }) => ({ metric: name, type, path }))

type Metric = (typeof SUMS | typeof AVERAGES | typeof FIRSTS)[number]['metric']
export interface HealthWorkout {
  start: string
  kind: string
  title?: string
  minutes: number
  app: string
}
/** A day. Every number is missing when no app wrote it for that day. */
export interface HealthDay extends Partial<Record<Metric, number>> {
  day: string
  /** Not a whole day: the first one there is, or the one the phone last sent something on, or later. */
  partial?: true
  steps?: number
  /** How much of the day `totalKcal` covers: under 1440 the total is too low for the whole day. */
  totalKcalMinutes?: number
  heartRateAverageBpm?: number
  heartRateMinBpm?: number
  heartRateMaxBpm?: number
  heartRateSamples?: number
  /** The mean from 01:00 to 05:00, by the same app: finer than the watch's own resting heart rate. */
  nightHeartRateBpm?: number
  skinTemperatureDeltaCelsius?: number
  sleepStart?: string
  sleepEnd?: string
  asleepMinutes?: number
  inBedMinutes?: number
  awakeMinutes?: number
  lightMinutes?: number
  deepMinutes?: number
  remMinutes?: number
  /** In how many parts the night was slept. */
  sleepParts?: number
  napMinutes?: number
  workoutMinutes?: number
  workouts?: HealthWorkout[]
  /** Only where a number is from another app than `sources` says. */
  apps?: Record<string, string>
}

const MINUTE = 60_000
export const round = (n: number, digits = 0): number => {
  const f = 10 ** digits
  return Math.round(n * f) / f
}
/** Seconds east of UTC as Temporal writes a zone. */
export function offsetZone(seconds: number): string {
  const m = Math.round(Math.abs(seconds) / 60)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${seconds < 0 ? '-' : '+'}${two(Math.floor(m / 60))}:${two(m % 60)}`
}
const localDay = (ms: number, zone: number) => Math.floor((ms + zone * 1000) / DAY_MS)
const localHour = (ms: number, zone: number) => ((((ms + zone * 1000) % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000

/** The sessions without a second copy of the same one: of two that share more than half of the shorter,
    the one earlier in the list stays. */
export function apart<T extends { start: number; end: number }>(sessions: readonly T[]): T[] {
  const kept: T[] = []
  for (const s of sessions) {
    const copy = kept.some(
      k => Math.min(k.end, s.end) - Math.max(k.start, s.start) > Math.min(k.end - k.start, s.end - s.start) / 2
    )
    if (!copy) kept.push(s)
  }
  return kept
}

/* ------------------------------------------------------------------- sleep ---- */

type Sleep = Pick<
  HealthDay,
  | 'sleepStart'
  | 'sleepEnd'
  | 'asleepMinutes'
  | 'inBedMinutes'
  | 'awakeMinutes'
  | 'lightMinutes'
  | 'deepMinutes'
  | 'remMinutes'
  | 'sleepParts'
  | 'napMinutes'
>
// Awake for longer than this between two sessions, they are two sleeps.
const SAME_NIGHT = 3 * 60 * MINUTE
// Once its parts are joined, a sleep is a nap when it ends in the afternoon or is this short.
const NIGHT_ENDS_BEFORE = 15
const NIGHT_LASTS = 3 * 60 * MINUTE
const endsLate = (s: HealthSession) => localHour(s.end, s.endZone) >= NIGHT_ENDS_BEFORE

/** The stages of a session, the ones that make no sense left out. */
export function stagesOf(s: HealthSession): { start: number; end: number; name: string }[] {
  const list = Array.isArray(s.data.stages) ? (s.data.stages as unknown[]) : []
  return list.flatMap(st => {
    const { start, end, stage } = (st ?? {}) as { start?: unknown; end?: unknown; stage?: unknown }
    if (typeof start !== 'number' || typeof end !== 'number' || typeof stage !== 'number' || end <= start) return []
    // Outside its own session a stage is a mistake.
    if (start < s.start || end > s.end) return []
    return [{ start, end, name: SLEEP_STAGES[stage] ?? 'unknown' }]
  })
}
/** Minutes by stage; without any stage (an app that only knows from when to when) all of it is sleep. */
function minutesOf(s: HealthSession) {
  const by = { awake: 0, light: 0, deep: 0, rem: 0, asleep: 0 }
  const stages = stagesOf(s)
  const staged = stages.length > 0
  for (const { start, end, name } of stages) {
    if (name === 'awake' || name === 'awake in bed') by.awake += end - start
    else if (name === 'light' || name === 'deep' || name === 'rem' || name === 'asleep') by[name] += end - start
  }
  if (!staged) by.asleep = s.end - s.start
  return { ...by, staged }
}

/** One app's sleeps by the day they end on, each in the parts it was slept in. */
export function sleepsByDay(sessions: readonly HealthSession[]): Map<number, HealthSession[][]> {
  const longestFirst = [...sessions].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
  const inOrder = apart(longestFirst).sort((a, b) => a.start - b.start)
  const sleeps: HealthSession[][] = []
  for (const s of inOrder) {
    const last = sleeps.at(-1)
    const before = last?.at(-1)
    // A nap after lunch does not make an afternoon of the night before it.
    const isLater = before && !endsLate(before) && endsLate(s)
    if (last && before && s.start - before.end <= SAME_NIGHT && !isLater) last.push(s)
    else sleeps.push([s])
  }
  const days = new Map<number, HealthSession[][]>()
  for (const parts of sleeps) {
    const end = parts.at(-1) as HealthSession
    const day = localDay(end.end, end.endZone)
    days.set(day, [...(days.get(day) ?? []), parts])
  }
  return days
}
/** One app's sleep by the day it ends on: the night, and what was slept beside it. */
export const sleepByDay = (sessions: readonly HealthSession[]): Map<number, Sleep> =>
  new Map([...sleepsByDay(sessions)].map(([day, list]) => [day, sleepOf(list)]))

function sleepOf(sleeps: HealthSession[][]): Sleep {
  const length = (parts: HealthSession[]) => parts.reduce((n, s) => n + s.end - s.start, 0)
  const isNight = (parts: HealthSession[]) => !endsLate(parts.at(-1) as HealthSession) && length(parts) >= NIGHT_LASTS
  const night = sleeps.filter(isNight).flat()
  const asleepIn = (parts: HealthSession[]) =>
    parts.map(minutesOf).reduce((n, m) => n + m.asleep + m.light + m.deep + m.rem, 0)
  const naps = sleeps.filter(s => !isNight(s))
  const out: Sleep = {}
  if (night.length) {
    const [first, last] = [night[0] as HealthSession, night.at(-1) as HealthSession]
    const minutes = night.map(minutesOf)
    const sum = (k: 'awake' | 'light' | 'deep' | 'rem') => round(minutes.reduce((n, m) => n + m[k], 0) / MINUTE)
    out.sleepStart = isoAt(first.start, offsetZone(first.zone))
    out.sleepEnd = isoAt(last.end, offsetZone(last.endZone))
    out.asleepMinutes = round(asleepIn(night) / MINUTE)
    out.inBedMinutes = round(length(night) / MINUTE)
    out.sleepParts = night.length
    if (minutes.some(m => m.staged)) out.awakeMinutes = sum('awake')
    // An app that tells awake from asleep only says nothing about deep sleep: that is not 0 minutes of it.
    if (minutes.some(m => m.light || m.deep || m.rem)) {
      out.lightMinutes = sum('light')
      out.deepMinutes = sum('deep')
      out.remMinutes = sum('rem')
    }
  }
  if (naps.length) out.napMinutes = round(naps.reduce((n, s) => n + asleepIn(s), 0) / MINUTE)
  return out
}

/* -------------------------------------------------------------------- days ---- */

/** What the queries found, for buildDays. */
export interface HealthFound {
  first: number
  last: number
  /** The day the phone last sent something, or null when it never did. */
  uploaded: number | null
  /** The first day of what is measured all day long: it began before the watch or the phone did. */
  started: number | null
  steps: readonly { day: string; steps: number }[]
  sums: readonly (HealthDayValue & { minutes: number })[]
  readings: readonly (HealthDayValue & { first: number })[]
  heart: readonly { origin: string; day: number; average: number; min: number; max: number; count: number }[]
  /** Heart rate by hour, of the hours of NIGHT_HOURS. */
  nights: readonly { origin: string; day: number; total: number; count: number }[]
  skin: readonly { origin: string; day: number; average: number }[]
  sleep: readonly HealthSession[]
  workouts: readonly HealthSession[]
  /** By type, the apps that wrote it, the first choice first. A type with one app may be left out. */
  apps: ReadonlyMap<string, readonly string[]>
}
export interface HealthDaysAnswer {
  days: HealthDay[]
  /** The app each number is from, by its package name. */
  sources: Record<string, string>
}

const byOrigin = <T extends { origin: string }>(rows: readonly T[]) => Map.groupBy(rows, r => r.origin)

/** The workouts on the days they start, one that two apps wrote only once: the first choice's. */
function addWorkouts(
  days: ReadonlyMap<number, HealthDay>,
  workouts: readonly HealthSession[],
  rank: (origin: string) => number
) {
  const chosen = apart([...workouts].sort((a, b) => rank(a.origin) - rank(b.origin) || a.start - b.start))
  for (const w of chosen.sort((a, b) => a.start - b.start)) {
    const row = days.get(localDay(w.start, w.zone))
    if (!row) continue
    const minutes = round((w.end - w.start) / MINUTE)
    const { exerciseType, title } = w.data
    row.workoutMinutes = (row.workoutMinutes ?? 0) + minutes
    ;(row.workouts ??= []).push({
      start: isoAt(w.start, offsetZone(w.zone)),
      kind: exerciseName(exerciseType),
      ...(typeof title === 'string' && title ? { title } : {}),
      minutes,
      app: w.origin
    })
  }
}

/** The rows, and where their numbers come from. For each type and day the first app that has it is read,
    whole: two apps' numbers are never added up or averaged. */
export function buildDays(f: HealthFound): HealthDaysAnswer {
  const days = new Map<number, HealthDay>()
  for (let n = f.first; n <= f.last; n++)
    days.set(n, {
      day: dayFrom(n),
      ...((f.uploaded !== null && n >= f.uploaded) || n === f.started ? { partial: true as const } : {})
    })
  const from = new Map<string, Map<number, string>>()
  const note = (name: string, day: number, app: string) => {
    const seen = from.get(name) ?? new Map<number, string>()
    from.set(name, seen.set(day, app))
  }
  const rankOf = (type: string) => {
    const order = f.apps.get(type) ?? []
    return (origin: string) => (order.includes(origin) ? order.indexOf(origin) : order.length)
  }

  const dayOfIso = new Map([...days].map(([n, d]) => [d.day, n]))
  for (const s of f.steps) {
    const n = dayOfIso.get(s.day)
    const row = n === undefined ? undefined : days.get(n)
    if (n === undefined || !row) continue
    row.steps = s.steps
    note('steps', n, 'healthconnect.aggregate')
  }

  // One app for each type and day, so that a food's energy and protein are of the same diary.
  const pick = <T extends { type: string; origin: string; day: number }>(rows: readonly T[]) =>
    [...Map.groupBy(rows, r => `${r.type} ${r.day}`).values()].flatMap(list => {
      const rank = rankOf((list[0] as T).type)
      const best = list.reduce((a, b) => (rank(b.origin) < rank(a.origin) ? b : a)).origin
      return list.filter(r => r.origin === best)
    })
  const putValue = (r: HealthDayValue, list: readonly { metric: string; digits: number }[], value: number) => {
    const row = days.get(r.day)
    const m = list.find(x => x.metric === r.metric)
    if (!row || !m) return
    row[m.metric as Metric] = round(value, m.digits)
    note(m.metric, r.day, r.origin)
  }
  for (const r of pick(f.sums)) {
    putValue(r, SUMS, r.value)
    const row = days.get(r.day)
    if (row && r.metric === 'totalKcal') row.totalKcalMinutes = Math.min(round(r.minutes), 1500)
  }
  for (const r of pick(f.readings)) {
    putValue(r, AVERAGES, r.value)
    putValue(r, FIRSTS, r.first)
  }
  const put = (n: number, name: string, origin: string, values: Partial<HealthDay>) => {
    const row = days.get(n)
    if (!row) return
    Object.assign(row, values)
    note(name, n, origin)
  }
  const nights = Map.groupBy(f.nights, r => `${r.day} ${r.origin}`)
  for (const r of pick(f.heart.map(h => ({ ...h, type: 'HeartRate' })))) {
    const hours = nights.get(`${r.day} ${r.origin}`)
    const count = hours?.reduce((n, h) => n + h.count, 0)
    put(r.day, 'heartRateAverageBpm', r.origin, {
      heartRateAverageBpm: round(r.average, 1),
      heartRateMinBpm: round(r.min),
      heartRateMaxBpm: round(r.max),
      heartRateSamples: r.count,
      ...(hours && count ? { nightHeartRateBpm: round(hours.reduce((n, h) => n + h.total, 0) / count, 1) } : {})
    })
  }
  for (const r of pick(f.skin.map(h => ({ ...h, type: 'SkinTemperature' }))))
    put(r.day, 'skinTemperatureDeltaCelsius', r.origin, { skinTemperatureDeltaCelsius: round(r.average, 2) })

  const slept = [...byOrigin(f.sleep)].flatMap(([origin, sessions]) =>
    [...sleepByDay(sessions)].map(([day, sleep]) => ({ type: 'SleepSession', origin, day, sleep }))
  )
  // An app that has the night goes before one that only has a nap.
  const withNight = new Set(slept.filter(n => n.sleep.sleepStart).map(n => n.day))
  for (const n of pick(slept.filter(n => n.sleep.sleepStart || !withNight.has(n.day))))
    put(n.day, 'sleep', n.origin, n.sleep)

  addWorkouts(days, f.workouts, rankOf('ExerciseSession'))
  return { days: [...days.values()], sources: sourcesOf(from, days) }
}
export const exerciseName = (n: unknown): string =>
  (typeof n === 'number' ? EXERCISE_TYPES[n] : undefined) ?? `exercise type ${typeof n === 'number' ? n : 'unknown'}`

/** The app most days of a number are from; a day from another one says so itself. */
function sourcesOf(from: Map<string, Map<number, string>>, days: Map<number, HealthDay>): Record<string, string> {
  const sources: Record<string, string> = {}
  for (const [name, seen] of from) {
    const count = new Map<string, number>()
    for (const app of seen.values()) count.set(app, (count.get(app) ?? 0) + 1)
    const [main] = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] as [string, number]
    sources[name] = main
    for (const [n, app] of seen) {
      const row = days.get(n)
      if (row && app !== main) (row.apps ??= {})[name] = app
    }
  }
  return sources
}
