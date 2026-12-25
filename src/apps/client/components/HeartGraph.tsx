// Heart rate over a stretch of time (issue #603), a day by the minute or a workout by ten seconds: a line coloured by zone
// and grey below them, with what was done in it marked. Where there is no reading there is no line. A finger or the mouse
// on it reads a point.
import { useId, useMemo, useState, type PointerEvent } from 'react'
import { HEART_ZONES, type ZoneLimits } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { zoneColor } from '../lib/heart-zones.ts'
import './heart-graph.css'

export interface GraphMark {
  key: string
  start: number
  end: number
  color: string
}
export interface HeartGraphProps {
  start: number
  end: number
  /** The steps with a reading, oldest first: when each begins, how long all of them are, and the average of each. */
  at: readonly number[]
  step: number
  bpm: readonly number[]
  marks: readonly GraphMark[]
  /** What stands under it, and where. */
  ticks: readonly { at: number; label: string }[]
  /** Without a reading for longer than this the line breaks. For a watch that reads seldom it is longer, up to five times. */
  hole: number
  /** The beats it begins at, or lower where there are fewer. */
  low: number
  limits: ZoneLimits | null
  /** What the line above says before anything is touched, and of the step that is, after its beats. */
  hint: string
  say: (at: number) => string
  /** A second line under that, for what is longer. */
  more?: { hint: string; say: (at: number) => string }
  ariaLabel: string
}

const W = 340
const H = 200
const LEFT = 26
const RIGHT = 6
const TOP = 10
/** Under the line: a lane for the marks, and the hours. */
const LANE = H - 30
const BOTTOM = LANE - 6
/** What stays free over the highest of the line and the limits, as a part of the height under it. */
const HEADROOM = 0.1
/** The points in rows without a hole: a watch that reads every few minutes is no row of dots. */
function rowsOf({ at, step, bpm, hole }: Pick<HeartGraphProps, 'at' | 'step' | 'bpm' | 'hole'>): [number, number][][] {
  const apart = at.slice(1).map((v, i) => v - (at[i] ?? 0))
  const usual = [...apart].sort((a, b) => a - b)[apart.length >> 1] ?? step
  const most = Math.min(hole * 5, Math.max(hole, usual * 2.5))
  const rows: [number, number][][] = []
  at.forEach((v, i) => {
    const point: [number, number] = [v + step / 2, bpm[i] ?? 0]
    if (i === 0 || (apart[i - 1] ?? 0) > most) rows.push([point])
    else rows.at(-1)?.push(point)
  })
  return rows
}

/** Where a time and a heart rate are in the picture. */
function placeOf({ start, end, bpm, limits, low }: Pick<HeartGraphProps, 'start' | 'end' | 'bpm' | 'limits' | 'low'>) {
  // Without spreading a day of readings into Math.min's arguments.
  const least = bpm.reduce((a, b) => Math.min(a, b), low)
  // Peak is always in the picture: a line that ends at the top would not say how far below it that is.
  const most = bpm.reduce((a, b) => Math.max(a, b), limits ? limits[2] : 120)
  const lo = Math.floor(least / 10) * 10
  const hi = most + (most - lo) * HEADROOM
  return {
    X: (at: number) => LEFT + ((at - start) / (end - start)) * (W - LEFT - RIGHT),
    Y: (v: number) => TOP + ((hi - v) / (hi - lo)) * (BOTTOM - TOP)
  }
}

export default function HeartGraph(p: HeartGraphProps) {
  const { start, end, at, step, bpm, hole, limits, low } = p
  const id = useId()
  const [on, setOn] = useState<number | null>(null)
  const { X, Y } = useMemo(() => placeOf({ start, end, bpm, limits, low }), [start, end, bpm, limits, low])
  const path = useMemo(
    () =>
      rowsOf({ at, step, bpm, hole })
        .map(
          row => 'M' + row.map(([x, v]) => `${X(x).toFixed(1)} ${Y(v).toFixed(1)}`).join('L') + (row[1] ? '' : 'h.1')
        )
        .join(''),
    [at, step, bpm, hole, X, Y]
  )
  // The line takes its colour from its height: hard steps where the zones begin. Averages are counted in whole beats.
  const steps = limits?.map((l, i) => ({ y: (Y(l - 0.5) - TOP) / (BOTTOM - TOP), zone: HEART_ZONES[i] ?? 'peak' }))
  const levels = limits ?? [100]

  const read = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = start + ((((e.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - RIGHT)) * (end - start)
    const m = x - step / 2
    let best = -1
    at.forEach((v, i) => {
      if (best < 0 || Math.abs(v - m) < Math.abs((at[best] ?? 0) - m)) best = i
    })
    setOn(best < 0 ? null : best)
  }
  const [touched, beats] = on === null ? [undefined, undefined] : [at[on], bpm[on]]
  return (
    <div className="hgraph">
      <p className="hgraph-read" aria-hidden="true">
        {touched !== undefined && beats !== undefined ? (
          <>
            <b>{t('{0} bpm', Math.round(beats))}</b> {p.say(touched)}
          </>
        ) : (
          p.hint
        )}
      </p>
      {p.more && (
        <p className="hgraph-read" aria-hidden="true">
          {touched === undefined ? p.more.hint : p.more.say(touched)}
        </p>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={p.ariaLabel}
        style={{ aspectRatio: `${W}/${H}` }}
        onPointerDown={read}
        onPointerMove={read}
        onPointerLeave={() => setOn(null)}
      >
        {steps && (
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={TOP} y2={BOTTOM}>
              {[...steps].reverse().map(({ y, zone }, i, all) => (
                <Stop key={zone} from={i ? (all[i - 1]?.y ?? 0) : 0} to={y} color={zoneColor(zone)} />
              ))}
              <Stop from={steps[0]?.y ?? 0} to={1} color="var(--grey)" />
            </linearGradient>
          </defs>
        )}
        {p.marks.map(m => {
          const x = X(Math.max(m.start, start))
          const w = Math.max(1.5, X(Math.min(m.end, end)) - x)
          return (
            <g key={m.key}>
              <rect x={x} y={TOP} width={w} height={LANE - TOP} fill={m.color} opacity="0.1" />
              <rect x={x} y={LANE} width={w} height="5" rx="1.5" fill={m.color} />
            </g>
          )
        })}
        {levels.map((l, i) => (
          <g key={l}>
            <line
              x1={LEFT}
              x2={W - RIGHT}
              y1={Y(l)}
              y2={Y(l)}
              {...(HEART_ZONES[i] === 'peak'
                ? { stroke: 'var(--red)', strokeWidth: 1.5, strokeLinecap: 'round', strokeDasharray: '0 4' }
                : { stroke: 'var(--sep)', strokeWidth: 1, strokeDasharray: '2 3' })}
            />
            <text x={LEFT - 4} y={Y(l) + 3.5} textAnchor="end">
              {l}
            </text>
          </g>
        ))}
        {p.ticks.map((k, i, all) => (
          <text
            key={k.at}
            x={X(k.at)}
            y={H - 8}
            textAnchor={i === 0 ? 'start' : i === all.length - 1 && X(k.at) > W - 20 ? 'end' : 'middle'}
          >
            {k.label}
          </text>
        ))}
        <path
          d={path}
          fill="none"
          stroke={steps ? `url(#${id})` : 'var(--grey)'}
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {touched !== undefined && beats !== undefined && (
          <>
            <line
              x1={X(touched + step / 2)}
              x2={X(touched + step / 2)}
              y1={TOP}
              y2={LANE}
              stroke="var(--label-3)"
              strokeWidth="1"
            />
            <circle cx={X(touched + step / 2)} cy={Y(beats)} r="3.5" fill="var(--label)" />
          </>
        )}
      </svg>
    </div>
  )
}

function Stop({ from, to, color }: { from: number; to: number; color: string }) {
  const place = (v: number) => Math.min(1, Math.max(0, v))
  return (
    <>
      <stop offset={place(from)} stopColor={color} />
      <stop offset={place(to)} stopColor={color} />
    </>
  )
}
