// Body fat % beside the weigh-ins (the Home body weight chart): one value a day, over the same days.
import type { Millis } from '../types/model.ts'
import { bodyCompLists } from './health-read.ts'
import { measurementSeries, type MeasurementEntry } from './measurements.ts'
import { dayOf } from './time.ts'

/** A point on the chart: its moment, its day and the value. */
interface DayPoint {
  t: Millis
  d: string
  y: number
}

/**
 * Body fat for a chart of `weighIns` (oldest first), clipped to their first and last day, oldest
 * first. A value you typed in Body measurements wins over the scale's on its day; of several scale
 * readings on a day, the one nearest that day's weigh-in counts, else the first. A day with a
 * weigh-in puts both at the same moment, so the two lines meet on it.
 */
export function bodyFatBeside(
  weighIns: readonly DayPoint[],
  measurements: MeasurementEntry[] | undefined,
  bodyComp: unknown
): DayPoint[] {
  const from = weighIns[0]?.d,
    to = weighIns.at(-1)?.d
  if (!from || !to) return []
  const weighed = new Map(weighIns.map(p => [p.d, p.t]))
  const byDay = new Map<string, { t: Millis; y: number }>()
  for (const r of bodyCompLists(bodyComp).fat ?? []) {
    const d = dayOf(r.t)
    if (d < from || d > to) continue
    const had = byDay.get(d),
      at = weighed.get(d)
    if (!had || (at != null && Math.abs(r.t - at) < Math.abs(had.t - at))) byDay.set(d, { t: r.t, y: r.v })
  }
  for (const p of measurementSeries({ measurements }, 'bodyFat'))
    if (p.y != null && p.d >= from && p.d <= to) byDay.set(p.d, { t: p.t, y: p.y })
  return [...byDay].map(([d, p]) => ({ t: weighed.get(d) ?? p.t, d, y: p.y })).sort((a, b) => a.t - b.t)
}
