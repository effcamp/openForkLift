// The weekly rate (#759): how fast the weight moves, for steering a cut or a bulk. Whether it moves at all is the rule of the
// scale's page (scale-course.ts), on its days at 1M, so that the two never disagree (#592). How fast is the line through the
// last three weeks.
import { changeSince, weightCourse, type CourseChange } from './scale-course.ts'
import type { WeighInLog } from './scale-log.ts'
import { addDays, daysBetween } from './time.ts'
import { LB_PER_KG } from './units.ts'
import type { ISODate } from './model.ts'

/** Whether it changed: the shortest range of the scale's page. In three weeks a lean bulk is seldom more than the scatter. */
export const CHANGE_DAYS = 30
/** How fast: with more days, the steady ones before a new cut would make it look slower than it is. */
export const RATE_DAYS = 21
/** Fewer weigh-ins in those days, or closer together, say nothing about the pace. */
const MIN_WEIGHINS = 6
const MIN_SPAN_DAYS = 10

export interface WeightRate {
  /** What the scale's page says of these days; null with fewer than two weigh-ins in them. */
  change: CourseChange | null
  /** In the weigh-ins' own unit, and in percent of the mean weight; null where a number would be only noise, or old. */
  weekly: { perWeek: number; pct: number } | null
  /** Whether there are enough weigh-ins in the last RATE_DAYS to say anything about the pace. */
  enough: boolean
}
/** S.rateGoal. */
export interface RateGoal {
  dir?: unknown
  by?: unknown
  lo?: unknown
  hi?: unknown
}
/** The corridor rateCorridor makes of a goal. */
export interface RateCorridor {
  dir: 'lose' | 'gain' | 'hold'
  by: 'w' | '%'
  min: number
  max: number
}

/**
 * The weekly rate up to `today`: the straight line (least squares) through the last RATE_DAYS. The line and not the trend's own
 * difference, which lags: of a cut begun a month ago that shows two thirds. Where the change's days at this rate would come to no
 * more than its limit, or to the other direction, there is no number: after the end of a cut the trend still falls.
 */
export function weightRate(log: WeighInLog, today: ISODate): WeightRate {
  const course = weightCourse(log)
  const change = changeSince(course, 'weight', addDays(today, -CHANGE_DAYS))
  const from = addDays(today, 1 - RATE_DAYS)
  const pts = course.filter(p => p.d >= from && p.d <= today).map(p => ({ x: daysBetween(from, p.d), y: p.v }))
  const enough = pts.length >= MIN_WEIGHINS && (pts.at(-1)?.x ?? 0) - (pts[0]?.x ?? 0) >= MIN_SPAN_DAYS
  if (!change?.beyond || !enough) return { change, weekly: null, enough }
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length,
    my = pts.reduce((s, p) => s + p.y, 0) / pts.length
  const slope = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / pts.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  const days = daysBetween(change.from.d, change.to.d)
  if (slope * days * Math.sign(change.delta) <= change.limit) return { change, weekly: null, enough }
  const perWeek = slope * 7
  const inUnit = perWeek * (log.unit === 'lb' ? LB_PER_KG : 1)
  return { change, weekly: { perWeek: inUnit, pct: (perWeek / my) * 100 }, enough }
}

/**
 * The corridor a profile aims its rate at (S.rateGoal): `dir` lose, gain or hold, `by` '%' (of
 * body weight) or 'w' (the profile's unit), and `lo`/`hi` as sizes, never signed: "lose 0.5 to 1
 * a week" is { dir: 'lose', lo: 0.5, hi: 1 }. Hold keeps within ±hi. Null when it makes no sense.
 */
export function rateCorridor(goal: RateGoal | null | undefined): RateCorridor | null {
  if (!goal || (goal.dir !== 'lose' && goal.dir !== 'gain' && goal.dir !== 'hold')) return null
  const lo = Math.abs(Number(goal.lo) || 0),
    hi = Math.abs(Number(goal.hi) || 0)
  const [a, b] = lo <= hi ? [lo, hi] : [hi, lo]
  if (!(b > 0)) return null
  const by = goal.by === 'w' ? 'w' : '%'
  if (goal.dir === 'hold') return { dir: 'hold', by, min: -b, max: b }
  return goal.dir === 'lose' ? { dir: 'lose', by, min: -b, max: -a } : { dir: 'gain', by, min: a, max: b }
}

/**
 * Where a rate sits against the corridor: 'in', 'fast' (losing or gaining harder than planned),
 * 'slow', or for hold 'off' (drifting out either way). Null without a corridor or a number to go by;
 * only a hold needs none: about the same is what it asks for.
 */
export function rateStatus(
  { change, weekly, enough }: WeightRate,
  goal: RateGoal | null | undefined
): 'in' | 'fast' | 'slow' | 'off' | null {
  const c = rateCorridor(goal)
  if (!c) return null
  if (!weekly) return c.dir === 'hold' && enough && change?.beyond === false ? 'in' : null
  const v = c.by === 'w' ? weekly.perWeek : weekly.pct
  // What the card shows is rounded to two decimals; the verdict goes by the same number.
  const r = Math.round(v * 100) / 100
  if (r >= c.min && r <= c.max) return 'in'
  if (c.dir === 'hold') return 'off'
  if (c.dir === 'lose') return r < c.min ? 'fast' : 'slow'
  return r > c.max ? 'fast' : 'slow'
}
