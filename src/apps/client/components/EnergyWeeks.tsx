// What was eaten a day in each week, as bars, with what is burned as a line over them. A week with too
// little logged to compare is faint. The numbers are in the list under it, so the chart has no tooltip.
import { fmtDate, fmtNum } from '@forklift/core/format'
import { axisValues } from './LineChart.tsx'

export interface EnergyWeek {
  /** the Monday */
  from: string
  /** a day's energy, in the unit shown */
  eaten: number | null
  burn: number | null
  weak: boolean
}

const W = 340
const H = 150
const L = 34
const R = 12
const TOP = 10
const BOTTOM = 22

export default function EnergyWeeks({ weeks, ariaLabel }: { weeks: EnergyWeek[]; ariaLabel: string }) {
  const max = Math.max(1, ...weeks.flatMap(w => [w.eaten ?? 0, w.burn ?? 0])) * 1.08
  const Y = (v: number) => TOP + (1 - v / max) * (H - TOP - BOTTOM)
  const slot = (W - L - R) / weeks.length
  const mid = (i: number) => L + slot * (i + 0.5)
  const bar = Math.min(26, slot * 0.7)
  const burn = weeks.flatMap((w, i) => (w.burn === null ? [] : [{ x: mid(i), y: Y(w.burn) }]))
  const every = Math.ceil(weeks.length / 4)
  const lastBurn = burn[burn.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} style={{ aspectRatio: `${W}/${H}` }}>
      {axisValues(0, max).map(v => (
        <g key={v}>
          <line x1={L} y1={Y(v)} x2={W - R} y2={Y(v)} stroke="var(--sep-op)" strokeWidth="1" />
          <text x={L - 5} y={Y(v) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">
            {fmtNum(v)}
          </text>
        </g>
      ))}
      {weeks.map((w, i) => (
        <g key={w.from}>
          {w.eaten !== null && (
            <rect
              x={mid(i) - bar / 2}
              y={Y(w.eaten)}
              width={bar}
              height={Y(0) - Y(w.eaten)}
              rx={Math.min(3, bar / 4)}
              fill="var(--acc)"
              opacity={w.weak ? 0.3 : 1}
            />
          )}
          {i % every === 0 && (
            <text x={mid(i)} y={H - 7} textAnchor="middle" fontSize="9.5" fill="var(--label-2)">
              {fmtDate(w.from, true)}
            </text>
          )}
        </g>
      ))}
      <polyline
        points={burn.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke="var(--orange)"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {lastBurn && <circle cx={lastBurn.x} cy={lastBurn.y} r="3.5" fill="var(--orange)" />}
    </svg>
  )
}
