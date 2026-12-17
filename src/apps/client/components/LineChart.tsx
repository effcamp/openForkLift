import { useLayoutEffect, useRef, useState, type JSX, type MouseEvent, type TouchEvent } from 'react'
import { fmtNum, fmtDate, MONTHS, isoOf } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'

/** One point: when (ms), the value, its day if known, a mark (0 to 1) and a tooltip note. */
export interface ChartPoint {
  t: number
  y: number
  d?: string
  m?: number | null
  note?: string
}

/** One of several lines: its points, colour and spoken name. */
export interface ChartSeries {
  points: ChartPoint[]
  color: string
  label?: string
}

/** A second line on its own scale, read off the right edge. Its points must lie within the
    chart's own days, oldest first. */
export interface RightLine {
  points: ChartPoint[]
  color: string
  unit?: string
  label: string
}

export interface LineChartProps {
  points: ChartPoint[] | null | undefined
  h?: number
  unit?: string
  color?: string
  axes?: boolean
  goal?: number | null
  invert?: boolean
  series?: ChartSeries[] | null
  right?: RightLine | null
  trend?: ChartPoint[] | null
  yHint?: { hi?: string } | null
  tickPrefix?: string
  ariaLabel?: string | null
}

interface Tick {
  t: number
  txt: string
  anchor?: 'start' | 'middle' | 'end'
}

interface HoverPoint {
  x: number
  y: number
  t: number
  iso: string
  /** The value, or null on a day only the right line has. */
  v: number | null
  note?: string
  /** The trend that day. */
  trend?: number
  /** The right line's value and height that day. */
  right?: { v: number; y: number }
}

/** A worked-out value as it is written; the line itself is drawn unrounded, or it would climb in steps. */
const tenth = (v: number) => Math.round(v * 10) / 10
const written = (ps: ChartPoint[]) => ps.map(p => ({ ...p, y: tenth(p.y) }))

const W = 340 // viewBox width; the svg stretches to its container, height comes from `h`

/** The lowest and highest value with a little room around them, never an empty range. `least` is
    the smallest span worth filling the plot with. */
function paddedRange(ys: number[], least = 0): [number, number] {
  let lo = Math.min(...ys),
    hi = Math.max(...ys)
  if (hi - lo < least) {
    const mid = (lo + hi) / 2
    lo = mid - least / 2
    hi = mid + least / 2
  }
  if (lo === hi) {
    lo -= 1
    hi += 1
  }
  const pad = (hi - lo) * 0.12
  return [lo - pad, hi + pad]
}

/** Round values to label an axis with, about three of them. */
export function axisValues(min: number, max: number): number[] {
  const raw = (max - min) / 3
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  let step = 10 * pow
  for (const m of [1, 2, 2.5, 5, 10])
    if (raw <= m * pow) {
      step = m * pow
      break
    }
  const out: number[] = []
  // Snapped to the step, so adding it up never drifts, and `|| 0` turns the -0 that
  // Math.ceil gives a range just under zero into a plain 0 instead of a "-0" label.
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v / step) * step || 0)
  return out
}

// points: [{ t: ms, y: num, d?: iso, m?: 0..1, note?: str }] sorted by t.
//   m    marks the point — a second reading carried by the same dot (bigger and more solid =
//        more of it). Used for effort on the weight curve, where the two belong on one line:
//        the same weight with less left in the tank is not the same session.
//   note extra text for that point's tooltip.
// opts: { h, unit, color, axes, goal, invert, series, right }
//   invert flips the y axis, for a scale that counts down as it gets harder (RIR). Without it
//   a curve of reps-in-reserve reads upside down, with the hardest sets at the floor.
//   trend draws the line through these points instead and the chart's own as faint dots behind it:
//   readings that jump about (weigh-ins) with their trend (core/weight-trend.ts).
//   yHint names the direction of the y axis in words ({ hi: 'Harder' }), drawn over the axis, for a
//   scale whose numbers alone read the wrong way round (RIR, where 0 is the hardest set).
//   tickPrefix goes in front of every y tick ("RIR 0"), so the axis says which scale it counts.
//   series draws several lines instead of one: [{ points, color, label? }] (issue #145, one per set
//   number). `points` then only anchors the hover — one per date, its `note` the tooltip — and
//   the y axis spans every series. A `label` names that line to a screen reader.
//   right draws a second line with a scale and unit of its own, ticks on the right edge (body fat
//   beside body weight). Without points in it the chart is drawn as if it was not given.
//   ariaLabel names the whole chart out loud (role="img"), the way StackBar names its bar. Without
//   it the chart is shapes and axis ticks: the numbers only come out of a hover, which needs a
//   pointer. Same prop name and same reading as StackBar, so the two chart kinds say themselves
//   the same way.
export default function LineChart({
  points,
  h = 150,
  unit = '',
  color = 'var(--acc)',
  axes = true,
  goal = null,
  invert = false,
  series = null,
  right = null,
  trend = null,
  yHint = null,
  tickPrefix = '',
  ariaLabel = null
}: LineChartProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<HoverPoint | null>(null) // { x, y, iso, v }

  // A new dataset has different coordinates and meaning, so never carry the previous
  // point selection into it. Layout timing removes the marker before the new chart paints.
  useLayoutEffect(() => {
    setHover(null)
  }, [points, right?.points])

  // The tooltip is placed after layout, from its measured size, because the chart
  // lives in an overflow-clipped box: a fixed half-width offset (what this used to
  // do) hangs the label off the edge on the first and last point, and the clip then
  // eats it. Reading offsetWidth here also covers translated labels, which are not
  // all the same length. Writing straight to the node's style keeps this off the
  // render path — hover fires on every mouse move.
  useLayoutEffect(() => {
    const tip = tipRef.current,
      wrap = wrapRef.current
    if (!hover || !tip || !wrap) return
    const cw = wrap.clientWidth,
      ch = wrap.clientHeight
    const tw = tip.offsetWidth,
      th = tip.offsetHeight
    const M = 4 // breathing room against the clip
    const cx = (hover.x / W) * cw,
      cy = (hover.y / h) * ch
    tip.style.left = Math.max(M, Math.min(cw - tw - M, cx - tw / 2)) + 'px'
    // Parked at the top, but dropped below the point when the point sits high
    // enough that the label would cover the very value it is reporting.
    tip.style.top = (cy < th + 14 ? Math.min(ch - th - M, cy + 14) : M) + 'px'
  })

  const first = points?.[0]
  if (!points || !first) return <div className="empty small">{t('No data yet')}</div>
  const H = h
  const rightPts = right?.points ?? []
  const P = {
    l: axes ? (tickPrefix ? 44 : 34) : 8,
    r: axes && rightPts.length ? 34 : 12,
    t: yHint?.hi ? 24 : 10,
    b: axes ? 22 : 8
  }
  const single = points.length === 1
  const pts = single ? [first, first] : points
  const multi = Array.isArray(series) && series.length > 0
  const lines = series ?? []
  const smooth = trend?.length ? trend : null
  const ys = multi ? lines.flatMap(s => s.points.map(p => p.y)) : [...pts, ...(smooth ?? [])].map(p => p.y)
  if (goal != null && isFinite(goal)) ys.push(goal)
  const [ymin, ymax] = paddedRange(ys)
  const t0 = first.t,
    t1 = (pts[pts.length - 1] ?? first).t || t0 + 1
  const X = (t: number) => (t1 === t0 ? (P.l + W - P.r) / 2 : P.l + ((t - t0) / (t1 - t0)) * (W - P.l - P.r))
  const Y = (y: number) => {
    const f = (y - ymin) / (ymax - ymin)
    return P.t + (invert ? f : 1 - f) * (H - P.t - P.b)
  }
  // At least one whole unit high: a tenth up or down is not drawn as a cliff, and the ticks stay
  // apart once they are rounded to the one decimal they are written with.
  const [rmin, rmax] = rightPts.length
    ? paddedRange(
        rightPts.map(p => p.y),
        1
      )
    : [0, 1]
  const YR = (y: number) => P.t + (1 - (y - rmin) / (rmax - rmin)) * (H - P.t - P.b)

  const gridlines: JSX.Element[] = []
  if (axes) {
    for (const v of axisValues(ymin, ymax)) {
      const y = Y(v)
      gridlines.push(
        <g key={'y' + v}>
          <line x1={P.l} y1={y} x2={W - P.r} y2={y} stroke="var(--sep-op)" strokeWidth="1" />
          <text x={P.l - 5} y={y + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">
            {tickPrefix}
            {fmtNum(v)}
          </text>
        </g>
      )
    }
    // The right line's scale: labels only, the grid stays the left one's. Tinted with the line's
    // colour, so it says which line it belongs to (plain where color-mix is unknown).
    if (rightPts.length)
      for (const v of axisValues(rmin, rmax))
        gridlines.push(
          <text
            key={'r' + v}
            className="cax-r"
            x={W - P.r + 5}
            y={YR(v) + 3.5}
            textAnchor="start"
            fontSize="9.5"
            fill="var(--label-2)"
            style={{ fill: `color-mix(in srgb, ${right?.color} 60%, var(--label))` }}
          >
            {fmtNum(v)}
            {right?.unit ?? ''}
          </text>
        )
    const d0 = new Date(t0),
      d1 = new Date(t1)
    const ticks: Tick[] = []
    let m = new Date(d0.getFullYear(), d0.getMonth() + 1, 1)
    while (m <= d1) {
      ticks.push({ t: +m, txt: t(MONTHS[m.getMonth()] ?? '') })
      m = new Date(m.getFullYear(), m.getMonth() + 1, 1)
    }
    if (ticks.length === 0 && !single) {
      // Start, middle and end. A span of a day or two gives the same date twice ("16 Oct | 17 Oct |
      // 17 Oct"), so each date is written once: the end kept over a middle that reads the same,
      // and a span inside one day gets one date, in the middle.
      for (let i = 0; i <= 2; i++) {
        const tv = t0 + ((t1 - t0) * i) / 2,
          dd = new Date(tv)
        const tk: Tick = {
          t: tv,
          txt: dd.getDate() + ' ' + t(MONTHS[dd.getMonth()] ?? ''),
          anchor: i === 0 ? 'start' : i === 2 ? 'end' : 'middle'
        }
        if (ticks[ticks.length - 1]?.txt === tk.txt) {
          if (i === 2) ticks[ticks.length - 1] = tk
          continue
        }
        ticks.push(tk)
      }
      const only = ticks[0]
      if (only && ticks.length < 2) ticks[0] = { ...only, t: (t0 + t1) / 2, anchor: 'middle' }
    } else if (ticks.length >= 13) {
      // Twelve month names come round again from the thirteenth month on ("Apr | … | Mar | Apr"),
      // so each month then says its year: "Apr '25". Counted in months, not milliseconds, so a span
      // of exactly a year and a day, or one across a clock change, is caught as well.
      for (const tk of ticks) tk.txt += " '" + String(new Date(tk.t).getFullYear()).slice(2)
    }
    const every = Math.max(1, Math.ceil(ticks.length / 7))
    ticks.forEach((tk, i) => {
      if (i % every) return
      const x = X(tk.t)
      gridlines.push(
        <g key={'x' + i}>
          <line x1={x} y1={P.t} x2={x} y2={H - P.b} stroke="var(--sep-op)" strokeWidth="1" />
          <text x={x} y={H - 7} textAnchor={tk.anchor || 'middle'} fontSize="9.5" fill="var(--label-2)">
            {tk.txt}
          </text>
        </g>
      )
    })
  }

  const line = smooth ?? pts
  const poly = line.map(p => X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')
  const last = pts[pts.length - 1] ?? first
  const start = line[0] ?? first,
    end = line[line.length - 1] ?? last
  const gid = 'g' + Math.round(t0 % 1e7) + '_' + H
  const hoverSource = single ? [first] : points
  const isoAt = (p: ChartPoint) => p.d || isoOf(new Date(p.t))
  const rightByDay = new Map(rightPts.map(p => [isoAt(p), p]))
  const hoverDays = new Set(hoverSource.map(isoAt))
  const trendByDay = new Map(smooth?.map(p => [isoAt(p), p.y]))
  const showYear =
    new Set([...hoverDays, ...rightByDay.keys()].map(iso => new Date(iso + 'T12:00:00').getFullYear())).size > 1
  const hoverPts: HoverPoint[] = hoverSource.map(p => {
    const r = rightByDay.get(isoAt(p))
    return {
      x: X(p.t),
      y: Y(p.y),
      t: p.t,
      iso: isoAt(p),
      v: p.y,
      note: p.note,
      trend: trendByDay.get(isoAt(p)),
      right: r && { v: r.y, y: YR(r.y) }
    }
  })
  // The days only the right line has can be pointed at too.
  for (const [iso, p] of rightByDay)
    if (!hoverDays.has(iso))
      hoverPts.push({ x: X(p.t), y: YR(p.y), t: p.t, iso, v: null, right: { v: p.y, y: YR(p.y) } })
  const marked = points.some(p => p.m != null)

  // Spoken for a screen reader: the two ends of the line, not every point. A year of weigh-ins
  // read point by point is a minute of numbers that says what the curve already said in a second,
  // and the points in between are still reachable by hover. Endpoints and the goal line, because
  // those are what the eye takes in; the goal is drawn, so it is said too.
  const withUnit = (v: number, u = unit) => fmtNum(v) + (u ? ' ' + u : '')
  const day = (p: ChartPoint, withYear = showYear) => fmtDate(isoAt(p), true, withYear)
  const yearOf = (p: ChartPoint) => new Date(isoAt(p) + 'T12:00:00').getFullYear()
  const ends = (a: ChartPoint, b: ChartPoint, say: (p: ChartPoint) => string) =>
    a === b ? say(a) : t('{0} to {1}', say(a), say(b))
  // One line: date and value together, since nothing else anchors the value to a day.
  const lineRun = (ps: ChartPoint[], u = unit) => {
    const a = ps[0] ?? first,
      b = ps[ps.length - 1] ?? first
    return ends(a, b, p => day(p) + ' ' + withUnit(p.y, u))
  }
  // Several lines share one x axis, so the days are said once for all of them and each line brings
  // only its own two values. Repeating them per line, the five sets of a 5×5 read as ten dates and
  // no shape, and two sessions on one day say that day twice per line. The span is the axis's own,
  // so it is the widest of the lines, not whichever happens to come first, and the days are compared
  // as written rather than as timestamps: two sessions on one day are two points but one day, and
  // "Saturday to Saturday" is noise. Same rule the axis ticks follow for the same reason.
  //
  // Only the lines that carry points are described. A blood-pressure entry may hold the top number
  // without the bottom one (the pair is checked in the form, not in the stored entry), and
  // measurementSeries drops the missing key, so a series can arrive empty: nothing drawn, nothing
  // to say, and no value to reach for.
  const drawn = multi ? lines.filter(s => s.points?.length) : []
  const valueRun = (ps: ChartPoint[], name?: string, u = unit) => {
    const a = ps[0] ?? first,
      b = ps[ps.length - 1] ?? first
    return (name ? name + ' ' : '') + ends(a, b, p => withUnit(p.y, u))
  }
  const spanOf = (ps: ChartPoint[]) => {
    const p0 = ps[0] ?? first
    const a = ps.reduce((m, p) => (p.t < m.t ? p : m), p0)
    const b = ps.reduce((m, p) => (p.t > m.t ? p : m), p0)
    // showYear comes from the points the hover walks, which need not cover every series: a lone
    // diastolic reading sits in one series and not in those points, and would be said inside the
    // other year's range. These two ends are the earliest and the latest point there is, so when
    // they share a year nothing on the chart is outside it, and only the span needs the year.
    const withYear = showYear || yearOf(a) !== yearOf(b)
    const dFrom = day(a, withYear),
      dTo = day(b, withYear)
    return dFrom === dTo ? dFrom : t('{0} to {1}', dFrom, dTo)
  }
  const spoken = multi ? drawn.map(s => valueRun(s.points, s.label)).join(', ') : lineRun(pts)
  const span = multi && drawn.length ? ' (' + spanOf(drawn.flatMap(s => s.points)) + ')' : ''
  // The right line brings its own days only when it does not start and end with the first one.
  const firstR = rightPts[0],
    lastR = rightPts[rightPts.length - 1]
  const sameDays = !!firstR && !!lastR && isoAt(firstR) === isoAt(first) && isoAt(lastR) === isoAt(last)
  const spokenRight =
    !right || !firstR
      ? ''
      : sameDays
        ? valueRun(written(rightPts), right.label, right.unit)
        : right.label + ' ' + lineRun(written(rightPts), right.unit)
  const spokenTrend = smooth ? valueRun(written(smooth), t('Trend')) : ''
  const said = [
    spoken,
    spokenTrend,
    spokenRight,
    goal != null && isFinite(goal) ? t('Goal') + ' ' + withUnit(goal) : ''
  ]
    .filter(Boolean)
    .join(', ')
  // A name with nothing to report stays the bare label: "Blood pressure:" and then silence reads
  // as a broken chart.
  const aria = ariaLabel ? ariaLabel + span + (said ? ': ' + said : '') : null

  const onMove = (e: MouseEvent | TouchEvent) => {
    const c = 'touches' in e ? e.touches[0] : e
    if (c?.clientX === undefined) return
    const r = svgRef.current?.getBoundingClientRect()
    if (!r) return
    const w = r.width || W
    const vx = ((c.clientX - r.left) / w) * W
    let best = hoverPts[0]
    if (!best) return
    for (const p of hoverPts) if (Math.abs(p.x - vx) < Math.abs(best.x - vx)) best = p
    setHover(best)
  }

  return (
    <div
      className="chart-i"
      ref={wrapRef}
      onMouseMove={onMove}
      onMouseDown={onMove}
      onMouseLeave={() => setHover(null)}
      onTouchStart={onMove}
      onTouchMove={onMove}
    >
      {/* Named, so the subtree is presentational and the axis ticks are not read out a second
          time as loose numbers next to the name. Unnamed charts stay a plain svg. */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role={aria ? 'img' : undefined}
        aria-label={aria || undefined}
        style={{ aspectRatio: `${W}/${H}` }}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".18" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {gridlines}
        {yHint?.hi && (
          <text x="2" y="11" fontSize="9.5" fill="var(--label-2)">
            ↑ {yHint.hi}
          </text>
        )}
        {goal != null && isFinite(goal) && (
          <>
            <line
              x1={P.l}
              y1={Y(goal)}
              x2={W - P.r}
              y2={Y(goal)}
              stroke="var(--gold-ink)"
              strokeWidth="1.6"
              strokeDasharray="7 4"
            />
            {/* on the left when a second line ends on the right */}
            <text
              x={rightPts.length ? P.l + 3 : W - P.r - 2}
              y={Y(goal) - 5}
              textAnchor={rightPts.length ? 'start' : 'end'}
              fontSize="9.5"
              fontWeight="700"
              fill="var(--gold-ink)"
            >
              {fmtNum(goal)}
            </text>
          </>
        )}
        {right && rightPts.length > 0 && (
          <g className="cright">
            {rightPts.length > 1 && (
              <polyline
                points={rightPts.map(p => X(p.t).toFixed(1) + ',' + YR(p.y).toFixed(1)).join(' ')}
                fill="none"
                stroke={right.color}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {rightPts.slice(-1).map(p => (
              <circle key={p.t} cx={X(p.t)} cy={YR(p.y)} r="3.5" fill={right.color} />
            ))}
          </g>
        )}
        {/* The first series is drawn widest and underneath, each next one thinner on top, so
            lines that share their values show as nested stripes instead of hiding each other. */}
        {multi ? (
          lines.map((s, k) => {
            const sw = 2 + (lines.length - 1 - k) * 2.4
            return (
              <g key={'s' + k}>
                {s.points.length > 1 && (
                  <polyline
                    points={s.points.map(p => X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={sw}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {s.points.map((p, i) => (
                  <circle key={i} cx={X(p.t)} cy={Y(p.y)} r={sw / 2 + 1.2} fill={s.color} />
                ))}
              </g>
            )
          })
        ) : (
          <>
            <polygon
              points={`${X(start.t).toFixed(1)},${H - P.b} ${poly} ${X(end.t).toFixed(1)},${H - P.b}`}
              fill={`url(#${gid})`}
            />
            <polyline
              points={poly}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {marked &&
              pts.map((p, i) =>
                p.m == null ? null : (
                  <circle
                    key={'m' + i}
                    cx={X(p.t)}
                    cy={Y(p.y)}
                    r={2.4 + p.m * 3}
                    fill={color}
                    opacity={0.3 + p.m * 0.7}
                  />
                )
              )}
            {smooth &&
              hoverSource.map((p, i) => (
                <circle key={'p' + i} className="cdot" cx={X(p.t)} cy={Y(p.y)} r="1.8" fill={color} opacity=".45" />
              ))}
            <circle cx={X(end.t)} cy={Y(end.y)} r="4" fill={color} />
          </>
        )}
        {hover && (
          <g>
            <line
              className="cvl"
              x1={hover.x}
              y1={P.t}
              x2={hover.x}
              y2={H - P.b}
              stroke="var(--label-3)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {multi ? (
              lines.map((s, k) =>
                s.points
                  .filter(p => p.t === hover.t)
                  .map((p, i) => (
                    <circle
                      key={k + '_' + i}
                      cx={X(p.t)}
                      cy={Y(p.y)}
                      r="4.5"
                      fill={s.color}
                      stroke="var(--bg)"
                      strokeWidth="2"
                    />
                  ))
              )
            ) : (
              <>
                <line
                  className="chl"
                  x1={P.l}
                  y1={hover.y}
                  x2={W - P.r}
                  y2={hover.y}
                  stroke="var(--label-3)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                {hover.v != null && (
                  <circle cx={hover.x} cy={hover.y} r="5" fill={color} stroke="var(--bg)" strokeWidth="2" />
                )}
              </>
            )}
            {right && hover.right && (
              <circle cx={hover.x} cy={hover.right.y} r="4.5" fill={right.color} stroke="var(--bg)" strokeWidth="2" />
            )}
          </g>
        )}
      </svg>
      {hover && (
        <div className="ctip" ref={tipRef}>
          {multi ? (
            <>
              {fmtDate(hover.iso, true, showYear)}
              {hover.note ? ' · ' + hover.note : ''}
            </>
          ) : (
            <>
              {fmtDate(hover.iso, true, showYear)}
              {hover.v != null && ' · ' + withUnit(hover.v)}
              {hover.trend != null && ' · ' + t('Trend') + ' ' + withUnit(tenth(hover.trend))}
              {hover.note ? ' · ' + hover.note : ''}
            </>
          )}
          {right && hover.right && ' · ' + right.label + ' ' + withUnit(tenth(hover.right.v), right.unit)}
        </div>
      )}
    </div>
  )
}
