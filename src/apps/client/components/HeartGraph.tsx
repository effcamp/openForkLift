// Heart rate over a stretch of time (issue #603): a line through its minutes, coloured by zone and grey below them, with
// what was done and slept marked. Where there is no reading there is no line. A finger or the mouse on it reads a minute.
import { useId, useMemo, useState, type PointerEvent } from 'react'
import { fmtClockTime } from '@forklift/core/format'
import { HEART_ZONES, type ZoneLimits } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { SPORT_LABEL, type Sport } from '../lib/activities.ts'
import { zoneColor } from '../lib/heart-zones.ts'
import type { HeartDayGraph } from '../lib/heart-kept.ts'
import './heart-graph.css'

type Mark = HeartDayGraph['marks'][number]
export interface HeartGraphProps {
  start: number
  end: number
  /** Seconds east of UTC, and from when. */
  zones: HeartDayGraph['zones']
  /** Whole minutes since 1970 with a reading, oldest first, and the average of each. */
  minutes: readonly number[]
  bpm: readonly number[]
  marks: readonly Mark[]
  limits: ZoneLimits | null
  ariaLabel: string
}

const MINUTE = 60_000
const HOUR = 3_600_000
const W = 340
const H = 200
const LEFT = 26
const RIGHT = 6
const TOP = 10
/** Under the line: a lane for the marks, and the hours. */
const LANE = H - 30
const BOTTOM = LANE - 6
// A watch that reads every second or two misses a minute now and then; one that reads every ten is no row of dots.
const LEAST_GAP = 4

export const markColor = (part: Mark['part']): string =>
  part === 'lifting' ? 'var(--acc)' : part === 'activity' ? 'var(--teal)' : 'var(--indigo)'

/** The clock where it was, not where this phone is now. */
export function clockAt(at: number, zones: HeartGraphProps['zones']): string {
  const zone = zones.findLast(z => z.from <= at) ?? zones[0]
  return fmtClockTime(new Date(at + (zone?.offset ?? 0) * 1000).toISOString().slice(11, 16))
}
/** Midnight, six, noon, six: as each stretch of the day has them. */
function hoursOf({ start, end, zones }: Pick<HeartGraphProps, 'start' | 'end' | 'zones'>): number[] {
  return zones.flatMap((z, i) => {
    const from = i ? z.from : start
    const to = zones[i + 1]?.from ?? end + 1
    const shift = z.offset * 1000
    const out: number[] = []
    for (let at = Math.ceil((from + shift) / (6 * HOUR)) * 6 * HOUR - shift; at < to; at += 6 * HOUR) out.push(at)
    return out
  })
}

/** The minutes in rows without a hole: longer than a few minutes, and than this watch usually leaves. */
function rowsOf(minutes: readonly number[], bpm: readonly number[]): [number, number][][] {
  const steps = minutes.slice(1).map((m, i) => m - (minutes[i] ?? 0))
  const usual = [...steps].sort((a, b) => a - b)[steps.length >> 1] ?? 1
  const most = Math.max(LEAST_GAP, usual * 2.5)
  const rows: [number, number][][] = []
  minutes.forEach((m, i) => {
    const at: [number, number] = [m * MINUTE + MINUTE / 2, bpm[i] ?? 0]
    if (i === 0 || (steps[i - 1] ?? 0) > most) rows.push([at])
    else rows.at(-1)?.push(at)
  })
  return rows
}

/** Where a time and a heart rate are in the picture. */
function placeOf(start: number, end: number, bpm: readonly number[], limits: ZoneLimits | null) {
  // Without spreading a day of minutes into Math.min's arguments.
  const least = bpm.reduce((a, b) => Math.min(a, b), 60)
  const most = bpm.reduce((a, b) => Math.max(a, b), limits ? limits[1] : 120)
  const lo = Math.floor(least / 10) * 10
  const hi = Math.ceil((most + 2) / 10) * 10
  return {
    hi,
    X: (at: number) => LEFT + ((at - start) / (end - start)) * (W - LEFT - RIGHT),
    Y: (v: number) => TOP + ((hi - v) / (hi - lo)) * (BOTTOM - TOP)
  }
}

export default function HeartGraph(p: HeartGraphProps) {
  const { start, end, minutes, bpm, marks, limits, zones } = p
  const id = useId()
  const [on, setOn] = useState<number | null>(null)
  const { hi, X, Y } = useMemo(() => placeOf(start, end, bpm, limits), [start, end, bpm, limits])
  const path = useMemo(
    () =>
      rowsOf(minutes, bpm)
        .map(
          row => 'M' + row.map(([at, v]) => `${X(at).toFixed(1)} ${Y(v).toFixed(1)}`).join('L') + (row[1] ? '' : 'h.1')
        )
        .join(''),
    [minutes, bpm, X, Y]
  )
  // The line takes its colour from its height: hard steps where the zones begin. Averages are counted in whole beats.
  const steps = limits?.map((l, i) => ({ y: (Y(l - 0.5) - TOP) / (BOTTOM - TOP), zone: HEART_ZONES[i] ?? 'peak' }))
  const levels = limits ? limits.filter(l => l < hi) : [100].filter(l => l < hi)

  const read = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const at = start + ((((e.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - RIGHT)) * (end - start)
    const m = at / MINUTE - 0.5
    let best = -1
    minutes.forEach((v, i) => {
      if (best < 0 || Math.abs(v - m) < Math.abs((minutes[best] ?? 0) - m)) best = i
    })
    setOn(best < 0 ? null : best)
  }
  const at = on === null ? null : (minutes[on] ?? null)
  const beats = on === null ? null : (bpm[on] ?? null)
  const during = at === null ? undefined : marks.find(m => m.start <= at * MINUTE && m.end > at * MINUTE)
  return (
    <div className="hgraph">
      <p className="hgraph-read" aria-hidden="true">
        {at !== null && beats !== null ? (
          <>
            <b>{t('{0} bpm', Math.round(beats))}</b> {clockAt(at * MINUTE, zones)}
            {during && ' · ' + markText(during)}
          </>
        ) : (
          t('Touch the line to read a minute.')
        )}
      </p>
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
        {marks.map(m => {
          const x = X(Math.max(m.start, start))
          const w = Math.max(1.5, X(Math.min(m.end, end)) - x)
          return (
            <g key={m.part + m.start}>
              <rect x={x} y={TOP} width={w} height={LANE - TOP} fill={markColor(m.part)} opacity="0.1" />
              <rect x={x} y={LANE} width={w} height="5" rx="1.5" fill={markColor(m.part)} />
            </g>
          )
        })}
        {levels.map(l => (
          <g key={l}>
            <line
              x1={LEFT}
              x2={W - RIGHT}
              y1={Y(l)}
              y2={Y(l)}
              stroke="var(--sep)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <text x={LEFT - 4} y={Y(l) + 3.5} textAnchor="end">
              {l}
            </text>
          </g>
        ))}
        {hoursOf(p).map((h, i, all) => (
          <text
            key={h}
            x={X(h)}
            y={H - 8}
            textAnchor={i === 0 ? 'start' : i === all.length - 1 && X(h) > W - 20 ? 'end' : 'middle'}
          >
            {clockAt(h, zones).replace(':00', '')}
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
        {at !== null && beats !== null && (
          <>
            <line x1={X(at * MINUTE)} x2={X(at * MINUTE)} y1={TOP} y2={LANE} stroke="var(--label-3)" strokeWidth="1" />
            <circle cx={X(at * MINUTE + MINUTE / 2)} cy={Y(beats)} r="3.5" fill="var(--label)" />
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

/** What a mark is called: the workout's own name, or what the watch said. */
export function markText(m: Mark): string {
  if (m.part === 'sleep') return t('Sleep')
  // An activity logged here says its sport by its key.
  const sport = Object.hasOwn(SPORT_LABEL, m.name) ? SPORT_LABEL[m.name as Sport] : null
  if (sport) return t(sport)
  return m.name ? m.name.charAt(0).toUpperCase() + m.name.slice(1) : t('Workout')
}
