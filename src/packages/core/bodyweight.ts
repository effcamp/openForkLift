// Weigh-ins read back week by week (Discord 'Weight'). From one morning to the next, body weight
// moves with water, salt and the last meal by more than it moves in a month, so the number worth
// following is the week's mean — the one a single weigh-in on the card cannot give you.
import { shownNum, weekKey } from './format.ts'
import { addWeighIn, readingsOf, readingAt, timeOf, type WeighInState } from './weigh-ins.ts'
import { DAY_MS, dayOf, isDay, isInstant } from './time.ts'

/** One day of the weigh-in log as these helpers read it (weigh-ins.ts WeighInDay). */
export interface BwEntry {
  d?: string
  w?: unknown
  t?: unknown
  ins?: unknown
}
const listOf = <T>(v: readonly T[] | null | undefined): readonly T[] => (isList(v) ? v : [])
const isList = <T>(v: readonly T[] | null | undefined): v is readonly T[] => Array.isArray(v)

/** What a weight moved, as the difference of the two numbers shown, so it never contradicts them. */
export const weightMoved = (now: number, before: number): number => shownNum(shownNum(now) - shownNum(before))

/** Whether a change of the weight, now at `w`, goes towards the target. Null without a target or a change. */
export function towardsTarget(
  delta: number | null | undefined,
  w: number | null,
  target: number | null | undefined
): boolean | null {
  if (!delta || !target) return null
  return delta > 0 === target > (w ?? 0)
}

/** One week of weighInsByWeek. */
export interface WeightWeek<E extends BwEntry = BwEntry> {
  key: string
  n: number
  avg: number
  delta?: number | null
  entries: E[]
}

/**
 * The weigh-ins grouped into weeks, newest week first. Each week carries its mean, how many
 * weigh-ins it holds, the change of its mean from the week before it that has any (null for the
 * first), and its entries newest first. `ws` is the first day of the week (weekStartOf), so the
 * weeks are the ones the calendar and the week strip show. The stored order is not relied on,
 * and an entry with no day or no weight is skipped rather than averaged in as 0.
 * Returns [{ key, avg, n, delta, entries }], `key` being the iso date the week starts on.
 */
export function weeklyWeights<E extends BwEntry>(
  bodyweight: readonly (E | null | undefined)[] | null | undefined,
  ws?: number
): WeightWeek<E>[] {
  const byWeek = new Map<string, E[]>()
  for (const b of listOf(bodyweight)) {
    if (!b?.d || !(Number(b.w) > 0)) continue
    const key = weekKey(b.d, ws)
    let week = byWeek.get(key)
    if (!week) byWeek.set(key, (week = []))
    week.push(b)
  }
  const weeks: WeightWeek<E>[] = [...byWeek.keys()].sort().map(key => {
    const entries = (byWeek.get(key) ?? [])
      .slice()
      .sort((a, b) => ((a.d ?? '') < (b.d ?? '') ? 1 : (a.d ?? '') > (b.d ?? '') ? -1 : 0))
    return { key, n: entries.length, avg: entries.reduce((sum, b) => sum + Number(b.w), 0) / entries.length, entries }
  })
  weeks.forEach((week, i) => {
    week.delta = i ? week.avg - (weeks[i - 1]?.avg ?? NaN) : null
  })
  return weeks.reverse()
}

/**
 * Where a weigh-in day sits on a time axis. A day with timed weigh-ins (weigh-ins.ts) sits
 * at the time of the one its value comes from. Otherwise `t` is when it was typed, which is what
 * a sync merge goes by; for a weigh-in logged for an earlier day that is not on its day, so it is
 * put at noon of the day it is for instead.
 */
export function weighInAt(b: BwEntry): number {
  if (Array.isArray(b.ins)) {
    const r = readingsOf(b).find(x => x.at && x.w === Number(b.w))
    return readingAt(b.d ?? '', r ? r.at : null)
  }
  const t = Number(b.t)
  return t > 0 && isInstant(t) && dayOf(t) === b.d ? t : isDay(b.d) ? readingAt(b.d as string, null) : NaN
}

// Body weight at a moment, from the weigh-in log: the one rule every screen uses (relative
// strength, strength levels, volume with body weight counted, the calorie estimate), so they never
// disagree about the same day.
//   - weighed in at that moment: that reading
//   - weigh-ins on both sides within `maxGapDays`: the straight line between the last one before
//     and the next one after, by time (a Tuesday session between 80 on Monday and 79 on Thursday
//     reads 79.7, nearer the closer one; an average would say 79.5 whichever day it was)
//   - only one side within reach (none before the first weigh-in, none after the latest, or the
//     other one too far away): the nearest reading on that side
//   - nothing within `maxGapDays`: null. Pass Infinity to always get the nearest reading.
// A day's time is its reading's own (several a day, weigh-ins.ts), else noon of that day.
interface Point {
  t: number
  w: number
}
const sortedLog = new WeakMap<object, { n: number; pts: Point[] }>()
function weighInPoints(log: readonly (BwEntry | null | undefined)[]): Point[] {
  const hit = sortedLog.get(log)
  if (hit && hit.n === log.length) return hit.pts
  // A reading carries its day (d) and maybe its moment (t); one with only a moment is read by it.
  const pts = log
    .filter((b): b is BwEntry => !!b && (!!b.d || Number(b.t) > 0) && Number(b.w) > 0)
    .map(b => ({ t: b.d ? weighInAt(b) : Number(b.t), w: Number(b.w) }))
    .filter(p => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t)
  sortedLog.set(log, { n: log.length, pts })
  return pts
}
// The index of the first reading after t, by halving.
function firstAfter(pts: readonly { t: number }[], t: number): number {
  let lo = 0,
    hi = pts.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((pts[mid]?.t ?? NaN) <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function bodyweightAt(
  log: readonly (BwEntry | null | undefined)[] | null | undefined,
  t: number,
  maxGapDays: number = 30
): number | null {
  if (!Array.isArray(log) || !Number.isFinite(t)) return null
  const pts = weighInPoints(log)
  if (!pts.length) return null
  const lo = firstAfter(pts, t)
  const before = pts[lo - 1] ?? null,
    after = pts[lo] ?? null
  const limit = maxGapDays * DAY_MS
  const nearB = before && t - before.t <= limit ? before : null
  const nearA = after && after.t - t <= limit ? after : null
  if (nearB?.t === t) return nearB.w
  if (nearB && nearA) return nearB.w + (nearA.w - nearB.w) * ((t - nearB.t) / (nearA.t - nearB.t))
  return (nearB ?? nearA)?.w ?? null
}

/**
 * A weigh-in logged into the profile's list, the way the check-in before a workout does it: on the
 * day and at the time it was made, beside that day's others (#859), sorted. `at` is when it was made (ms).
 */
export function logWeighIn(s: WeighInState, w: unknown, at: number = Date.now()): boolean {
  const n = Math.round(Number(w) * 10) / 10
  if (!(n > 0)) return false
  return !!addWeighIn(s, { d: dayOf(at), at: timeOf(at), w: n, t: at })
}
