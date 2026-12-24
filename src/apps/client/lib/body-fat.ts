// Body fat % beside the weigh-ins (components/BodyWeightCard.tsx): one value a day.
import type { BodyCompRecord, Millis } from '@forklift/core/model'
import { bodyValue } from '@forklift/core/body-values'
import { bodyCompLists } from './health-read.ts'
import { measurementSeries, type MeasurementEntry } from '@forklift/core/measurements'
import { dayOf, isInstant } from '@forklift/core/time'
import type { StoredReading } from '@forklift/core/weigh-ins'

/** A point on the chart: its moment, its day and the value. */
export interface DayPoint {
  t: Millis
  d: string
  y: number
}

/** A weigh-in on the chart, with the day's readings (S.bodyweight `ins`) when it has them. */
interface WeighedDay extends DayPoint {
  ins?: unknown
}

// A scale saves the weight and the body fat of one step on it together.
const SAME_STEP = 5 * 60_000

/**
 * The day of a scale reading: that of the weigh-in from the same step on the scale, whose day was
 * decided where you were then. Without one, its day in the zone this device is in now.
 */
function dayFinder(weighIns: readonly WeighedDay[]): (t: Millis) => string {
  const steps: { t: Millis; d: string }[] = []
  // only what came from the scale: a typed one's `t` is when it was typed
  for (const b of weighIns)
    for (const r of (Array.isArray(b.ins) ? b.ins : []) as (StoredReading | null)[]) {
      const t = r?.seen?.t ?? (r?.src ? r.t : undefined)
      if (isInstant(t)) steps.push({ t, d: b.d })
    }
  return t => steps.find(s => Math.abs(s.t - t) <= SAME_STEP)?.d ?? dayOf(t)
}

/**
 * Gives every reading in `S.bodyComp` (mutated) without a day its day, stamped `now` so it syncs: the
 * server compares body fat with the food of that day and can't know where you were. Returns how many.
 */
export function dateBodyComp(S: { bodyComp?: unknown; bodyweight?: unknown }, now: Millis): number {
  const map = (S.bodyComp && typeof S.bodyComp === 'object' ? S.bodyComp : {}) as Record<
    string,
    BodyCompRecord | null | undefined
  >
  const undated = Object.entries(map).filter(([, r]) => r && !r.d && isInstant(r.t))
  if (!undated.length) return 0
  const dayAt = dayFinder(Array.isArray(S.bodyweight) ? (S.bodyweight as WeighedDay[]) : [])
  for (const [key, r] of undated) if (r) map[key] = { ...r, d: dayAt(r.t), _ts: now }
  return undated.length
}

/**
 * Body fat of every day that has one, oldest first. A value you typed in Body measurements wins over the scale's on its day;
 * of several scale readings on a day, the one nearest that day's weigh-in counts, else the first. A day with a weigh-in
 * (`weighIns`, oldest first) has it at that moment, so the two lines of a chart meet on it.
 */
export function bodyFatDays(
  weighIns: readonly WeighedDay[],
  measurements: MeasurementEntry[] | undefined,
  bodyComp: unknown
): DayPoint[] {
  const weighed = new Map(weighIns.map(p => [p.d, p.t]))
  const dayAt = dayFinder(weighIns)
  const byDay = new Map<string, { t: Millis; y: number }>()
  for (const r of bodyCompLists(bodyComp, weighIns).fat ?? []) {
    const v = bodyValue('fat', r.v)
    if (v === null || !isInstant(r.t)) continue
    const d = r.d ?? dayAt(r.t)
    const had = byDay.get(d),
      at = weighed.get(d)
    if (!had || (at != null && Math.abs(r.t - at) < Math.abs(had.t - at))) byDay.set(d, { t: r.t, y: v })
  }
  for (const p of measurementSeries({ measurements }, 'bodyFat')) if (p.y != null) byDay.set(p.d, { t: p.t, y: p.y })
  return [...byDay].map(([d, p]) => ({ t: weighed.get(d) ?? p.t, d, y: p.y })).sort((a, b) => a.t - b.t)
}

/** Those from the first to the last day of `weighIns` (oldest first): a chart of these has room for no others. */
export function withinDaysOf(weighIns: readonly DayPoint[], days: readonly DayPoint[]): DayPoint[] {
  const from = weighIns[0]?.d,
    to = weighIns.at(-1)?.d
  return from && to ? days.filter(p => p.d >= from && p.d <= to) : []
}
