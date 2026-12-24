// The course of what a scale says, value by value: a point a day, its trend, and whether it changed (#587). The one
// place that says so: the page (Stats, "Everything from your scale"), "From your scale" and get_measurements all ask here.
//
// A change is trend against trend, never one morning against another, and it is one only when it is
//   - larger than the person's own weigh-ins scatter, and
//   - still that large without the one weigh-in that counts most at either end, so that no odd morning decides.
// Where the numbers come from: docs/design/SCALE.md, "Is it a change?"
import { bodyDaysOf, type WeighInLog } from './scale-log.ts'
import { FAT_CLAMP, firstWeek, heaviest, median, trendAlong, WEIGHT_CLAMP } from './weight-trend.ts'
import { daysBetween, isDay } from './time.ts'
import { LB_PER_KG } from './units.ts'
import type { BodyKind } from './body-values.ts'
import type { ISODate } from './model.ts'

/** What has a course: what a scale says, the weight itself, and what follows from both. `fatKg` is the body fat in kg. */
export type CourseKind = BodyKind | 'weight' | 'bmi' | 'fatKg'

interface Rule {
  /** The smallest difference worth a word, in the value's unit (masses in kg), however steady the scale is. */
  least: number
  /** How far off the trend a reading may count (weight-trend.ts). */
  clamp: number
}
export const COURSE_RULES: Readonly<Record<CourseKind, Rule>> = {
  weight: { least: 0.2, clamp: WEIGHT_CLAMP },
  // As food and weight has it (food/lib/food-weight.ts).
  fat: { least: 0.5, clamp: FAT_CLAMP },
  muscle: { least: 0.3, clamp: WEIGHT_CLAMP },
  lean: { least: 0.3, clamp: WEIGHT_CLAMP },
  fatKg: { least: 0.3, clamp: FAT_CLAMP },
  water: { least: 0.3, clamp: WEIGHT_CLAMP },
  bone: { least: 0.1, clamp: WEIGHT_CLAMP },
  bmr: { least: 10, clamp: WEIGHT_CLAMP },
  // 0.2 kg at 178 cm, so that it says what the weight says.
  bmi: { least: 0.06, clamp: WEIGHT_CLAMP },
  visceral: { least: 0.5, clamp: FAT_CLAMP },
  ohm: { least: 5, clamp: FAT_CLAMP }
}

/** A day's value and the trend on that day. */
export interface CoursePoint {
  d: ISODate
  v: number
  trend: number
  /** Whether it came with a weigh-in here. False: from the health hub, worked out by another device's formula. */
  ours: boolean
}
export type Courses = Partial<Record<CourseKind, CoursePoint[]>>

type DayValue = Omit<CoursePoint, 'trend'>

/** The trend of each source by itself: a step from one formula to another is no change of the body. */
function withTrend(days: readonly DayValue[], clamp: number): CoursePoint[] {
  const own = (ours: boolean) => {
    const of = days.filter(x => x.ours === ours)
    const trend = trendAlong(of, clamp)
    return of.map((x, i) => ({ ...x, trend: trend[i] ?? x.v }))
  }
  return [...own(false), ...own(true)].sort((a, b) => (a.d < b.d ? -1 : 1))
}
/** The days of the latest one's source, which are the ones to compare. */
export function latestSource(course: readonly CoursePoint[]): CoursePoint[] {
  const last = course.at(-1)
  return course.filter(p => p.ours === last?.ours)
}
function coursesOf(values: Partial<Record<CourseKind, DayValue[]>>): Courses {
  const out: Courses = {}
  for (const [k, days] of Object.entries(values) as [CourseKind, DayValue[]][])
    if (days.length) out[k] = withTrend(days, COURSE_RULES[k].clamp)
  return out
}
function scaleDays(log: WeighInLog): Partial<Record<CourseKind, DayValue[]>> {
  const out: Partial<Record<CourseKind, DayValue[]>> = {}
  for (const { d, values, ours } of bodyDaysOf(log))
    for (const [k, v] of Object.entries(values) as [BodyKind, number][])
      (out[k] ??= []).push({ d, v, ours: ours[k] === true })
  return out
}
function weightDays(log: WeighInLog): DayValue[] {
  const perKg = log.unit === 'lb' ? LB_PER_KG : 1
  return (log.bodyweight ?? []).flatMap(b =>
    b && isDay(b.d) && Number(b.w) > 0 ? [{ d: b.d, v: Number(b.w) / perKg, ours: true }] : []
  )
}

/** The course of the weight in kg, typed in or from a scale; the same one as in allCourses. */
export const weightCourse = (log: WeighInLog): CoursePoint[] => withTrend(weightDays(log), COURSE_RULES.weight.clamp)

/** Whether a scale gave anything besides the weight, so that there is a course of it. */
export const hasScaleValues = (log: WeighInLog): boolean => Object.keys(scaleDays(log)).length > 0

/** The course of each value that a scale gave, oldest first, or of only these `kinds`. Empty without a scale. */
export function scaleCourses(log: WeighInLog, kinds?: readonly BodyKind[]): Courses {
  const days = scaleDays(log)
  return coursesOf(kinds ? Object.fromEntries(kinds.map(k => [k, days[k] ?? []])) : days)
}

/**
 * The same with what follows from them: the weight, the BMI (with a height), the lean mass of days that have a body fat and
 * a weight but no lean mass, and the fat in kg. Still empty without a scale, for a weight alone has its own place.
 */
export function allCourses(log: WeighInLog, heightCm?: number | null): Courses {
  const days = scaleDays(log)
  if (!Object.keys(days).length) return {}
  const weight = weightDays(log)
  const kgOn = new Map(weight.map(x => [x.d, x.v]))
  const lean = new Map((days.lean ?? []).map(x => [x.d, x]))
  for (const f of days.fat ?? []) {
    const kg = kgOn.get(f.d)
    if (kg !== undefined && !lean.has(f.d)) lean.set(f.d, { ...f, v: kg * (1 - f.v / 100) })
  }
  const byDay = [...lean.values()].sort((a, b) => (a.d < b.d ? -1 : 1))
  const fatOn = new Map((days.fat ?? []).map(x => [x.d, x.v]))
  const metres = Number(heightCm) / 100
  return coursesOf({
    ...days,
    weight,
    lean: byDay,
    // By the body fat, and so of the weight the scale saw: the day's may be corrected since, or another weigh-in's.
    fatKg: byDay.flatMap(x => {
      const pct = fatOn.get(x.d)
      const kg = pct === undefined ? (kgOn.get(x.d) ?? 0) - x.v : (x.v * pct) / (100 - pct)
      return kg > 0 ? [{ ...x, v: kg }] : []
    }),
    bmi: metres > 0 ? weight.map(x => ({ ...x, v: x.v / metres ** 2 })) : []
  })
}

/* ---------- is it a change? ---------- */

/** Fewer weigh-ins, or closer together, say nothing. */
const MIN_WEIGHINS = 6
const MIN_SPAN_DAYS = 10
/** So many of the latest weigh-ins say how far somebody's own scatter. */
const LATEST = 60
/** A trend that moved less than this many scatters may not have moved at all: with it one steady weight in 10 at most is
    called changed (test/scale-course.test.ts). */
const SURE = 1.5
/** After so many days next to nothing of where the line began is left in it. */
const BEGINNING_DAYS = 30
/** Readings that hold all of a first week, one a day. */
const FIRST_FEW = 7

/**
 * How far the readings scatter, as a standard deviation: how far each lies from the straight line between the one two before
 * and the one two after it. So a steady loss is no scatter, a gap is no scatter, and since the middle one of these distances
 * counts, neither is one odd morning. Two, and not the ones next to it: water that is up today is partly up tomorrow too.
 */
export function scatterOf(points: readonly { d: ISODate; v: number }[]): number {
  const off: number[] = []
  points.forEach((p, i) => {
    const a = points[i - 2],
      b = points[i + 2]
    if (!a || !b) return
    const w = daysBetween(a.d, p.d) / daysBetween(a.d, b.d)
    // Those two scatter as well, and this takes their part out.
    off.push(Math.abs(p.v - (a.v + (b.v - a.v) * w)) / Math.sqrt(1 + w ** 2 + (1 - w) ** 2))
  })
  // 1.4826 makes a standard deviation of a median distance.
  return off.length ? 1.4826 * median(off) : 0
}

export interface CourseChange {
  /** The first and the last day compared, with the trend on them. */
  from: { d: ISODate; trend: number }
  to: { d: ISODate; trend: number }
  /** The trend's difference, and the largest one that counts as none; both in the value's unit, masses in kg. */
  delta: number
  limit: number
  /** Whether it changed: false is "about the same", null is "not enough to tell". */
  beyond: boolean | null
}

/**
 * What became of a value from the first day in `from` … `to` to the last one; null with fewer than two days. Only days of the
 * latest one's source are compared.
 */
export function changeSince(
  course: readonly CoursePoint[] | undefined,
  kind: CourseKind,
  from: ISODate | null,
  to: ISODate | null = null
): CourseChange | null {
  const upTo = (course ?? []).filter(p => !to || p.d <= to)
  const last = upTo.at(-1)
  const own = latestSource(upTo)
  const start = own.findIndex(p => !from || p.d >= from)
  const first = own[start]
  if (!first || !last || first === last) return null

  const { least, clamp } = COURSE_RULES[kind]
  const delta = last.trend - first.trend
  const limit = Math.max(least, SURE * scatterOf(own.slice(-LATEST)))
  // Whether the change is there without one of the weigh-ins. When it is not, those of the same days see no change; where
  // there are none, before or after a long break, nobody knows.
  const without = (i: number): boolean | null => {
    const rest = own.filter((_, j) => j !== i)
    const at = rest.findIndex(p => p.d >= first.d)
    // One from long before the last day has no part in the trend there, and years of them need not be gone through again.
    const old = daysBetween(own[i]?.d ?? last.d, last.d) > 3 * BEGINNING_DAYS
    const trend = trendAlong(old ? rest.slice(0, Math.max(at + 1, FIRST_FEW)) : rest, clamp)
    const other = (old ? last.trend : (trend.at(-1) ?? 0)) - (trend[at] ?? 0)
    if (Math.sign(other) === Math.sign(delta) && Math.abs(other) > limit) return true
    const [a, b] = [rest[at]?.d, rest.at(-1)?.d]
    const near = (x: ISODate | undefined, y: ISODate) => x !== undefined && Math.abs(daysBetween(x, y)) <= MIN_SPAN_DAYS
    return near(a, first.d) && near(b, last.d) ? false : null
  }
  const beyond = (): boolean | null => {
    if (own.length < MIN_WEIGHINS || daysBetween(first.d, last.d) < MIN_SPAN_DAYS) return null
    if (Math.abs(delta) <= limit) return false
    // The line begins in the middle of the first week, so in a range from about then on each of that week's counts.
    const early = daysBetween(own[0]?.d ?? first.d, first.d) < BEGINNING_DAYS ? firstWeek(own).map((_, i) => i) : []
    for (const i of new Set([heaviest(own.slice(0, start + 1)), ...early, heaviest(own)])) {
      const still = without(i)
      if (still !== true) return still
    }
    return true
  }
  return {
    from: { d: first.d, trend: first.trend },
    to: { d: last.d, trend: last.trend },
    delta,
    limit,
    beyond: beyond()
  }
}
