// The trend line of the weight charts (core/weight-trend.ts trendAlong), over every
// weigh-in, so a chart that shows only the last month starts where the trend really was.
import { weighInAt } from '@forklift/core/bodyweight'
import { trendAlong } from '@forklift/core/weight-trend'
import type { ChartPoint } from '../components/LineChart.tsx'

/** A point for each weigh-in (oldest first), in the weigh-ins' unit. */
export function weightTrendPoints(weighIns: readonly { d: string; w: number }[]): ChartPoint[] {
  const trend = trendAlong(weighIns.map(b => ({ d: b.d, v: b.w })))
  return weighIns.map((b, i) => ({ t: weighInAt(b), y: trend[i] ?? b.w, d: b.d }))
}
