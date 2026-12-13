'use client'
// openGym's line chart (frontend/src/components/LineChart.jsx), ported as is so both apps draw
// curves the same way: a soft gradient under the line, dotted grid, month ticks, a dashed goal
// line with its value, a dot on the latest point, and a crosshair with a measured tooltip.
//
// points: [{ t: ms, y, d?: iso, note? }] sorted by t. series draws several lines instead of one
// ([{ points, color }]); `points` then only anchors the hover (one per date, its note the
// tooltip) and the first series is drawn widest underneath so equal values show as stripes.
// Trailing points flagged `open` (today, still being logged) are drawn dashed with a hollow dot.
import { useLayoutEffect, useRef, useState } from 'react'
import { splitOpenTail } from '@/lib/client/chart'

const W = 340 // viewBox width; the svg stretches to its container, height comes from `h`

export interface ChartPoint {
  t: number
  y: number
  d?: string
  note?: string
  /** still changing (today): drawn as a dashed "so far" segment */
  open?: boolean
}

export function LineChart({
  points,
  h = 150,
  unit = '',
  color = 'var(--acc)',
  axes = true,
  goal = null,
  series = null,
  formatValue,
  formatDate,
  monthName,
  empty,
  label,
}: {
  points: ChartPoint[]
  h?: number
  unit?: string
  color?: string
  axes?: boolean
  goal?: number | null
  series?: { points: ChartPoint[]; color: string; style?: 'dots' | 'line' }[] | null
  formatValue: (v: number) => string
  formatDate: (iso: string) => string
  monthName: (m: number) => string
  empty: string
  label?: string
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{ x: number; y: number; t: number; iso: string; v: number; note?: string } | null>(null)
  const [seen, setSeen] = useState(points)
  // a new dataset has other coordinates, so a selection never carries over
  if (seen !== points) {
    setSeen(points)
    setHover(null)
  }

  // the tooltip is placed after layout from its measured size, so it never hangs off an edge
  useLayoutEffect(() => {
    const tip = tipRef.current
    const wrap = wrapRef.current
    if (!hover || !tip || !wrap) return
    const cw = wrap.clientWidth
    const ch = wrap.clientHeight
    const tw = tip.offsetWidth
    const th = tip.offsetHeight
    const M = 4
    const cx = (hover.x / W) * cw
    const cy = (hover.y / h) * ch
    tip.style.left = Math.max(M, Math.min(cw - tw - M, cx - tw / 2)) + 'px'
    tip.style.top = (cy < th + 14 ? Math.min(ch - th - M, cy + 14) : M) + 'px'
  })

  if (!points || points.length === 0) return <div className="empty small">{empty}</div>
  const H = h
  const P = { l: axes ? 34 : 8, r: 12, t: 10, b: axes ? 22 : 8 }
  const single = points.length === 1
  const pts = single ? [points[0], points[0]] : points
  const multi = Array.isArray(series) && series.length > 0
  const ys = multi ? series!.flatMap((s) => s.points.map((p) => p.y)) : pts.map((p) => p.y)
  let ymin = Math.min(...ys)
  let ymax = Math.max(...ys)
  if (goal != null && isFinite(goal)) {
    ymin = Math.min(ymin, goal)
    ymax = Math.max(ymax, goal)
  }
  if (ymin === ymax) {
    ymin -= 1
    ymax += 1
  }
  const pad = (ymax - ymin) * 0.12
  ymin -= pad
  ymax += pad
  const t0 = pts[0].t
  const t1 = pts[pts.length - 1].t || t0 + 1
  const X = (t: number) => (t1 === t0 ? (P.l + W - P.r) / 2 : P.l + ((t - t0) / (t1 - t0)) * (W - P.l - P.r))
  const Y = (y: number) => P.t + (1 - (y - ymin) / (ymax - ymin)) * (H - P.t - P.b)

  const grid: React.ReactNode[] = []
  if (axes) {
    const range = ymax - ymin
    const raw = range / 3
    const pow = Math.pow(10, Math.floor(Math.log10(raw)))
    let step = 10 * pow
    for (const m of [1, 2, 2.5, 5, 10])
      if (raw <= m * pow) {
        step = m * pow
        break
      }
    for (let v0 = Math.ceil(ymin / step) * step; v0 <= ymax + 1e-9; v0 += step) {
      const v = Math.round(v0 / step) * step || 0
      const y = Y(v)
      grid.push(
        <g key={'y' + v}>
          <line x1={P.l} y1={y} x2={W - P.r} y2={y} stroke="var(--sep-op)" strokeWidth="1" strokeDasharray="2 4" />
          <text x={P.l - 5} y={y + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">{formatValue(v)}</text>
        </g>,
      )
    }
    const d0 = new Date(t0)
    const d1 = new Date(t1)
    const ticks: { t: number; txt: string; anchor?: 'start' | 'middle' | 'end' }[] = []
    let m = new Date(d0.getFullYear(), d0.getMonth() + 1, 1)
    while (m <= d1) {
      ticks.push({ t: +m, txt: monthName(m.getMonth()) })
      m = new Date(m.getFullYear(), m.getMonth() + 1, 1)
    }
    if (ticks.length === 0 && !single) {
      for (let i = 0; i <= 2; i++) {
        const tv = t0 + ((t1 - t0) * i) / 2
        const dd = new Date(tv)
        ticks.push({ t: tv, txt: dd.getDate() + ' ' + monthName(dd.getMonth()), anchor: i === 0 ? 'start' : i === 2 ? 'end' : 'middle' })
      }
    }
    const every = Math.max(1, Math.ceil(ticks.length / 7))
    ticks.forEach((tk, i) => {
      if (i % every) return
      const x = X(tk.t)
      grid.push(
        <g key={'x' + i}>
          <line x1={x} y1={P.t} x2={x} y2={H - P.b} stroke="var(--sep-op)" strokeWidth="1" strokeDasharray="2 4" />
          <text x={x} y={H - 7} textAnchor={tk.anchor || 'middle'} fontSize="9.5" fill="var(--label-2)">{tk.txt}</text>
        </g>,
      )
    })
  }

  const line = (ps: ChartPoint[]) => ps.map((p) => X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')
  const { closed, tail } = splitOpenTail(pts)
  const poly = line(closed)
  const last = pts[pts.length - 1]
  const lastClosed = closed[closed.length - 1]
  const gid = 'lc' + Math.round(t0 % 1e7) + '_' + H + '_' + color.replace(/\W/g, '')
  const hoverSource = single ? [points[0]] : points
  const hoverPts = hoverSource.map((p) => ({ x: X(p.t), y: Y(p.y), t: p.t, iso: p.d ?? new Date(p.t).toISOString().slice(0, 10), v: p.y, note: p.note }))

  const onMove = (e: React.MouseEvent | React.TouchEvent) => {
    const c = 'touches' in e ? e.touches[0] : e
    if (!c || c.clientX === undefined || !svgRef.current) return
    const r = svgRef.current.getBoundingClientRect()
    const w = r.width || W
    const vx = ((c.clientX - r.left) / w) * W
    let best = hoverPts[0]
    hoverPts.forEach((p) => {
      if (Math.abs(p.x - vx) < Math.abs(best.x - vx)) best = p
    })
    setHover(best)
  }

  return (
    <div className="chart">
      <div className="chart-i" ref={wrapRef} onMouseMove={onMove} onMouseDown={onMove} onMouseLeave={() => setHover(null)} onTouchStart={onMove} onTouchMove={onMove}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ aspectRatio: `${W}/${H}` }} role="img" aria-label={label}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {grid}
          {goal != null && isFinite(goal) && (
            <>
              <line x1={P.l} y1={Y(goal)} x2={W - P.r} y2={Y(goal)} stroke="var(--yellow)" strokeWidth="1.6" strokeDasharray="7 4" />
              <text x={W - P.r - 2} y={Y(goal) - 5} textAnchor="end" fontSize="9.5" fontWeight="700" fill="var(--yellow)" stroke="var(--surface)" strokeWidth="3" paintOrder="stroke">{formatValue(goal)}</text>
            </>
          )}
          {multi ? (
            series!.map((s, k) => {
              const sw = 2 + (series!.length - 1 - k) * 2.4
              // 'dots': scale weigh-ins as small points; 'line': a smooth trend without dots
              if (s.style === 'dots') return <g key={'s' + k}>{s.points.map((p, i) => <circle key={i} cx={X(p.t)} cy={Y(p.y)} r="2.6" fill={s.color} />)}</g>
              if (s.style === 'line')
                return s.points.length > 1 ? <polyline key={'s' + k} points={s.points.map((p) => X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" /> : null
              return (
                <g key={'s' + k}>
                  {s.points.length > 1 && (
                    <polyline points={s.points.map((p) => X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')} fill="none" stroke={s.color} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" />
                  )}
                  {s.points.map((p, i) => (
                    <circle key={i} cx={X(p.t)} cy={Y(p.y)} r={sw / 2 + 1.2} fill={s.color} />
                  ))}
                </g>
              )
            })
          ) : (
            <>
              {lastClosed && <polygon points={`${P.l},${H - P.b} ${poly} ${X(lastClosed.t).toFixed(1)},${H - P.b}`} fill={`url(#${gid})`} />}
              {closed.length > 1 && <polyline points={poly} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
              {tail.length > 1 && <polyline className="lc-open" points={line(tail)} fill="none" stroke={color} strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" opacity=".75" />}
              {last.open ? (
                <circle className="lc-open-dot" cx={X(last.t)} cy={Y(last.y)} r="3.5" fill="var(--surface)" stroke={color} strokeWidth="2" />
              ) : (
                <circle cx={X(last.t)} cy={Y(last.y)} r="4" fill={color} />
              )}
            </>
          )}
          {hover && (
            <g>
              <line x1={hover.x} y1={P.t} x2={hover.x} y2={H - P.b} stroke="var(--label-3)" strokeWidth="1" strokeDasharray="3 3" />
              {multi ? (
                series!.map((s, k) =>
                  s.points
                    .filter((p) => p.t === hover.t)
                    .map((p, i) => <circle key={k + '_' + i} cx={X(p.t)} cy={Y(p.y)} r="4.5" fill={s.color} stroke="var(--bg)" strokeWidth="2" />),
                )
              ) : (
                <>
                  <line x1={P.l} y1={hover.y} x2={W - P.r} y2={hover.y} stroke="var(--label-3)" strokeWidth="1" strokeDasharray="3 3" />
                  <circle cx={hover.x} cy={hover.y} r="5" fill={color} stroke="var(--bg)" strokeWidth="2" />
                </>
              )}
            </g>
          )}
        </svg>
        {hover && (
          <div className="ctip" ref={tipRef}>
            {multi ? (
              <>{formatDate(hover.iso)}{hover.note ? ' · ' + hover.note : ''}</>
            ) : (
              <>{formatDate(hover.iso)} · {formatValue(hover.v)}{unit ? ' ' + unit : ''}{hover.note ? ' · ' + hover.note : ''}</>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
