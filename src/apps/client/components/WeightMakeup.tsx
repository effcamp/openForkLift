// What the weight is made of over time: everything but fat, and the fat on top of it, so the upper edge is the weight. From
// zero, or the fat would look like more of it than it is.
import { axisValues, timeTicks } from './LineChart.tsx'
import { fmtNum } from '@forklift/core/format'

export interface MakeupPoint {
  t: number
  /** Everything else, and the fat, in the unit shown. */
  rest: number
  fat: number
}
const W = 340 // as LineChart: the svg stretches, the height is its own
const H = 150
const P = { l: 34, r: 12, t: 10, b: 22 }

export default function WeightMakeup({ points, label }: { points: readonly MakeupPoint[]; label: string }) {
  const [first, last] = [points[0], points.at(-1)]
  if (!first || !last || first === last) return null
  const top = Math.max(...points.map(p => p.rest + p.fat)) * 1.06
  const X = (t: number) => P.l + ((t - first.t) / (last.t - first.t)) * (W - P.l - P.r)
  const Y = (y: number) => P.t + (1 - y / top) * (H - P.t - P.b)
  const line = (of: (p: MakeupPoint) => number, ps = points) =>
    ps.map(p => `${X(p.t).toFixed(1)},${Y(of(p)).toFixed(1)}`).join(' ')
  const back = [...points].reverse()
  const ticks = timeTicks(first.t, last.t, false)
  const every = Math.max(1, Math.ceil(ticks.length / 7))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ aspectRatio: `${W}/${H}` }}>
      {axisValues(0, top).map(v => (
        <g key={v}>
          <line x1={P.l} y1={Y(v)} x2={W - P.r} y2={Y(v)} stroke="var(--sep-op)" />
          <text x={P.l - 5} y={Y(v) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">
            {fmtNum(v)}
          </text>
        </g>
      ))}
      <polygon
        points={`${line(p => p.rest)} ${X(last.t)},${Y(0)} ${X(first.t)},${Y(0)}`}
        fill="var(--acc)"
        opacity=".35"
      />
      <polygon points={`${line(p => p.rest + p.fat)} ${line(p => p.rest, back)}`} fill="var(--fat-line)" opacity=".7" />
      {ticks.map((tk, i) =>
        i % every ? null : (
          <text key={i} x={X(tk.t)} y={H - 7} textAnchor={tk.anchor ?? 'middle'} fontSize="9.5" fill="var(--label-2)">
            {tk.txt}
          </text>
        )
      )}
    </svg>
  )
}
