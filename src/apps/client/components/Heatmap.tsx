import { useEffect, useRef, useState } from 'react'
import { fmtVol, isoOf, todayISO, MONTHS, weekStartOf, weekDayOffset } from '@forklift/core/format'
import { workoutDay, workoutDuration, sessionVolume } from '@forklift/core/history'
import { t, tn } from '@forklift/core/i18n'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { Segmented } from './ui.tsx'
import { dayNoteOf, dayNoteLine } from '@forklift/core/day-notes'
import type { ReactNode } from 'react'
import type { State, Workout } from '@forklift/core/model'

type Metric = 'time' | 'vol'
interface DayAgg {
  n: number
  vol?: number
  min?: number
}

const normalizeMetric = (value: unknown): Metric => (value === 'vol' ? 'vol' : 'time')

type Agg = Record<string, DayAgg | undefined>
type Counts = Record<string, number> | null | undefined

// Each day's workouts (count, volume, minutes), or the given counts.
function dayTotals(S: State, counts: Counts): Agg {
  const agg: Agg = {}
  if (counts) {
    for (const [day, n] of Object.entries(counts)) if (n > 0) agg[day] = { n }
  } else
    (S.workouts || []).forEach((w: Workout) => {
      const day = workoutDay(w)
      if (!day) return
      const a = (agg[day] = agg[day] ?? { n: 0, vol: 0, min: 0 })
      a.n++
      // Recounted from the sets (sessionVolume), so units, per-side and the warm-up switch apply.
      a.vol = (a.vol ?? 0) + sessionVolume(w, S)
      a.min = (a.min ?? 0) + Math.max(0, Math.round(workoutDuration(w) / 60000))
    })
  return agg
}

// A day's shade, 0 (nothing) to 4, by the quartiles of the days that have something.
function levelsOf(agg: Agg, metricValue: 'n' | 'vol' | 'min') {
  const values = Object.values(agg)
    .map(a => a?.[metricValue] ?? 0)
    .filter(v => v > 0)
    .sort((a, b) => a - b)
  const q = (p: number): number =>
    values.length ? (values[Math.min(values.length - 1, Math.floor(p * values.length))] ?? 0) : 0
  const t1 = q(0.25),
    t2 = q(0.5),
    t3 = q(0.75)
  const level = (a: DayAgg | undefined) => {
    const v = a?.[metricValue]
    return !a ? 0 : !v ? 1 : v >= t3 ? 4 : v >= t2 ? 3 : v >= t1 ? 2 : 1
  }
  return level
}

// A day's tooltip: its count, its workouts, or its note.
function dayTitle(
  S: State,
  key: string,
  a: DayAgg | undefined,
  counts: Counts,
  countLabel: ((n: number) => string) | undefined,
  note: ReturnType<typeof dayNoteOf> | false
) {
  return (
    key +
    (a && counts
      ? ` · ${countLabel ? countLabel(a.n) : a.n}`
      : a
        ? ` · ${tn('{0} workout', '{0} workouts', a.n)} · ${t('{0} min', a.min)} · ${fmtVol(a.vol, S.unit || 'kg')}`
        : note
          ? ` · ${dayNoteLine(note, t)}`
          : '')
  )
}

// The 53 week columns and the month names above them.
function weekColumns({
  S,
  agg,
  counts,
  countLabel,
  onDay,
  level,
  start,
  today
}: {
  S: State
  agg: Agg
  counts: Counts
  countLabel: ((n: number) => string) | undefined
  onDay: ((iso: string) => void) | undefined
  level: (a: DayAgg | undefined) => number
  start: Date
  today: Date
}) {
  const months: ReactNode[] = [],
    cols: ReactNode[] = []
  let lastMonth = -1
  for (let wk = 0; wk <= 52; wk++) {
    const colStart = new Date(start)
    colStart.setDate(start.getDate() + wk * 7)
    const mo = colStart.getMonth()
    const showM = mo !== lastMonth && colStart.getDate() <= 7 && wk < 51
    months.push(<span key={wk}>{showM ? t(MONTHS[mo] ?? '') : ''}</span>)
    if (colStart.getDate() <= 7) lastMonth = mo
    const cells: ReactNode[] = []
    for (let d = 0; d < 7; d++) {
      const day = new Date(colStart)
      day.setDate(colStart.getDate() + d)
      const key: string = isoOf(day)
      const a = agg[key]
      // A day off with a note (#261): outlined, its note in the tooltip, and tappable like a
      // trained day so the note can be read (and changed) on a phone too.
      const note = !counts && !a && dayNoteOf(S, key)
      const cls =
        'hm-c l' +
        level(a) +
        (note ? ' noted' : '') +
        (key === todayISO() ? ' today' : '') +
        (day > today ? ' future' : '')
      cells.push(
        <div
          key={d}
          className={cls}
          title={dayTitle(S, key, a, counts, countLabel, note)}
          {...tappable(a || note ? () => onDay?.(key) : undefined)}
        />
      )
    }
    cols.push(
      <div key={wk} className="hm-col">
        {cells}
      </div>
    )
  }
  return { months, cols }
}

// GitHub-style activity heatmap, shaded by the selected time or volume metric per day.
// With `counts` ({ 'YYYY-MM-DD': n }) it draws those instead, with no Time/Volume switch: the
// progress-photo gallery's chart of the days that have photos (#949). `legend` is then the
// [fewer, more] words at the ends of the scale and `countLabel(n)` a day's tooltip.
export default function Heatmap({
  S,
  onDay,
  metric: selectedMetric,
  onMetricChange,
  counts,
  legend,
  countLabel
}: {
  S: State
  onDay?: (iso: string) => void
  metric?: Metric | null
  onMetricChange?: (m: Metric) => void
  /** A count per day in place of the workouts (another log on the same grid). */
  counts?: Record<string, number> | null
  legend?: [ReactNode, ReactNode]
  countLabel?: (n: number) => string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [localMetric, setLocalMetric] = useState(() => normalizeMetric(selectedMetric ?? S?.heatmapMetric))
  // Scrolled to today on the next frame, not inside the mount: reading scrollWidth there forced a
  // layout while the rest of Stats was still mounting (review 1.4.6).
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (wrapRef.current) wrapRef.current.scrollLeft = wrapRef.current.scrollWidth
    })
    return () => cancelAnimationFrame(id)
  }, [])

  const metric = normalizeMetric(selectedMetric ?? localMetric)
  const metricValue = counts ? 'n' : metric === 'vol' ? 'vol' : 'min'
  const changeMetric = (value: Metric) => {
    const next = normalizeMetric(value)
    if (selectedMetric == null) setLocalMetric(next)
    onMetricChange?.(next)
  }

  const agg = dayTotals(S, counts)
  const level = levelsOf(agg, metricValue)

  // oxlint-disable-next-line react/purity -- the grid ends today, read on each render
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const ws = weekStartOf(S)
  const end = new Date(today)
  end.setDate(today.getDate() - weekDayOffset(today.getDay(), ws))
  const start = new Date(end)
  start.setDate(end.getDate() - 52 * 7)

  const dayLabels: (string | null)[] = Array<string | null>(7).fill(null)
  dayLabels[weekDayOffset(1, ws)] = 'Mon'
  dayLabels[weekDayOffset(3, ws)] = 'Wed'
  dayLabels[weekDayOffset(5, ws)] = 'Fri'

  const { months, cols } = weekColumns({ S, agg, counts, countLabel, onDay, level, start, today })

  const [less, more] = counts
    ? (legend ?? ['', ''])
    : [t(metric === 'vol' ? 'Less volume' : 'Less time'), t(metric === 'vol' ? 'More volume' : 'More time')]
  return (
    <>
      {!counts && (
        <Segmented
          value={metric}
          onChange={changeMetric}
          options={[
            { value: 'time', label: t('Time') },
            { value: 'vol', label: t('Volume') }
          ]}
        />
      )}
      <div className="hm-wrap" ref={wrapRef}>
        <div className="hm-months" style={{ marginInlineStart: 30 }}>
          {months}
        </div>
        <div className="hm-body">
          <div className="hm-days">
            {dayLabels.map((lbl, i) => (
              <span key={i}>{lbl ? t(lbl) : ''}</span>
            ))}
          </div>
          <div className="hm-grid">{cols}</div>
        </div>
      </div>
      <div className="hm-legend">
        {less} <div className="hm-c l0" />
        <div className="hm-c l1" />
        <div className="hm-c l2" />
        <div className="hm-c l3" />
        <div className="hm-c l4" /> {more}
      </div>
    </>
  )
}
