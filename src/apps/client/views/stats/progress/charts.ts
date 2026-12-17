import { useMemo } from 'react'
import { isAssisted } from '@forklift/core/exercises'
import { fmtNum, fmtDate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { e1rmSeries, best1RM, formulaOf } from '@forklift/core/onerm'
import { maxRepsSeries } from '@forklift/core/pyramid'
import { perSetSessions, perSetLines, dropOffSet } from '../../../lib/per-set.ts'
import { relativeSeries } from '../../../lib/relative-strength.ts'
import { displayScale, scaleName, toScale, avgRir } from '../../../lib/effort.ts'
import { isOn } from '@forklift/core/modules'
import type { Workout } from '@forklift/core/model'
import { type LegendItem } from '../../../components/StatBars.tsx'
import type { ChartPoint, LineChartProps } from '../../../components/LineChart.tsx'
import type { Lift, sessionsOf } from './lift.ts'

/** One way to chart the exercise. A hook below gives null when there is nothing to draw that way. */
export interface ProgressChart {
  /** The metric it shows ('bodyweight' is one metric with two bases). */
  metric: string
  /** Its entry in the Chart menu. */
  value: string
  options: { value: string; label: string }[]
  points: ChartPoint[]
  /** How the line is drawn. */
  line: Pick<LineChartProps, 'unit' | 'color' | 'invert' | 'series' | 'tickPrefix' | 'yHint'>
  caption: string
  /** All-time, whatever the range. */
  best?: string
  legend?: LegendItem[]
  note?: string | null
  /** The note needs a drawn line. */
  noteWithLine?: boolean
}
type Sessions = ReturnType<typeof sessionsOf>

// Set 1 to 5 on the per-set chart: system colours, so each line keeps its hue in dark mode.
const SET_COLORS = ['var(--blue)', 'var(--green)', 'var(--orange)', 'var(--purple)', 'var(--pink)']

/** How close to failure each session was, when enough of them were rated. */
export function sessionEffort({ S }: Lift, { points }: Sessions) {
  const rirs = points.map(p => avgRir(p.sets))
  return { rirs, shown: isOn(S, 'effort') && rirs.filter(v => v != null).length >= 3 }
}
type SessionEffort = ReturnType<typeof sessionEffort>

function topCaption({ mode, repsOnly }: Lift) {
  if (mode === 'cardio') return t('Top speed per workout')
  if (mode === 'time') return t('Longest hold per workout')
  return repsOnly ? t('Most reps in a set per workout') : t('Best set weight per workout')
}

/** The top set of each workout, with its effort as how full the dot is. */
export function topChart(lift: Lift, { points, best }: Sessions, effort: SessionEffort, from: number): ProgressChart {
  const kind = displayScale(lift.S)
  const hd = scaleName(kind)
  return {
    metric: 'top',
    value: 'top',
    options: [{ value: 'top', label: t('Top set') }],
    points: points
      .map((p, i) => {
        const rir = effort.rirs[i]
        // 0 RIR (nothing left) is a full dot, 4+ a faint one; unrated sessions keep the plain line.
        const m = rir == null ? null : 1 - Math.min(4, Math.max(0, rir)) / 4
        return { t: p.t, y: p.y, d: p.d, m, note: rir == null ? undefined : hd + ' ' + fmtNum(toScale(kind, rir)) }
      })
      .filter(p => p.t >= from),
    line: { unit: lift.unit },
    caption: topCaption(lift),
    best: fmtNum(best) + ' ' + lift.unit,
    note: effort.shown
      ? t(
          'A fuller dot means less left in the tank. The same weight at a lower {0} is progress the line alone doesn’t show.',
          hd
        )
      : null
  }
}

// Effort on this exercise, per session. It rides on the top-set curve as well as having a
// curve of its own, because the two only mean something together: the same weight moved
// with more left in the tank is progress a weight-only chart draws as a flat line.
export function effortChart(
  lift: Lift,
  { points }: Sessions,
  effort: SessionEffort,
  from: number
): ProgressChart | null {
  if (!effort.shown) return null
  const kind = displayScale(lift.S)
  const hd = scaleName(kind)
  return {
    metric: 'effort',
    value: 'effort',
    options: [{ value: 'effort', label: t('Effort') }],
    points: points.flatMap((p, i) => {
      const rir = effort.rirs[i]
      return rir == null || p.t < from ? [] : [{ t: p.t, y: toScale(kind, rir) as number, d: p.d }]
    }),
    line: {
      unit: hd,
      color: 'var(--gold-ink)',
      invert: kind === 'rir',
      yHint: { hi: t('Harder') },
      tickPrefix: hd + ' '
    },
    caption: t('Average effort per workout')
  }
}

// Estimated 1RM (issue #18): only reps-mode training produces one, so cardio and timed
// work simply have no points and the chart stays hidden.
// Both memoised on the same inputs, and it has to start at e1rmSeries: LineChart clears its
// hover whenever `points` changes identity, so a chart array rebuilt on every render made the
// tooltip vanish under your finger the moment anything else on this screen re-rendered.
// Memoising only the .map() would not have helped: its dependency was itself rebuilt each time.
export function useE1rmChart({ XS, id, mode }: Lift, from: number): ProgressChart | null {
  const all = useMemo(() => (mode === 'reps' ? e1rmSeries(XS, id) : []), [XS, id, mode])
  const points = useMemo(() => all.filter(p => p.t >= from).map(p => ({ t: p.t, y: p.y, d: p.d })), [all, from])
  if (!all.length) return null
  const best = best1RM(XS, id)!
  return {
    metric: 'e1rm',
    value: 'e1rm',
    options: [{ value: 'e1rm', label: t('Est. 1RM') }],
    points,
    line: { unit: XS.unit },
    caption: t('Estimated 1RM per workout'),
    best: fmtNum(best.est) + ' ' + XS.unit,
    note: t(
      'Best estimate from {0} on {1}. An estimate, not a tested max.',
      fmtNum(best.w) + ' ' + XS.unit + ' × ' + best.r,
      fmtDate(best.d, true)
    )
  }
}

// Pyramid sets' Max sets: the most reps in one, per workout. The point of a Max set is seeing
// that number climb, which the top-set weight line does not show.
export function useMaxRepsChart({ XS, id, mode }: Lift, from: number): ProgressChart | null {
  const { workouts, unit } = XS
  const all = useMemo(
    () =>
      mode === 'reps'
        ? maxRepsSeries(workouts, id).map(p => ({
            t: p.t,
            y: p.y,
            d: p.d,
            note: p.w > 0 ? fmtNum(p.w) + ' ' + unit : undefined
          }))
        : [],
    [workouts, id, mode, unit]
  )
  const points = useMemo(
    () => all.filter((p): p is typeof p & { t: number } => p.t != null && p.t >= from),
    [all, from]
  )
  if (!all.length) return null
  return {
    metric: 'max',
    value: 'max',
    options: [{ value: 'max', label: t('Max reps') }],
    points,
    line: { unit: t('reps') },
    caption: t('Most reps in a Max set per workout'),
    best: Math.max(...all.map(p => p.y)) + ' ' + t('reps')
  }
}

type Formula = ReturnType<typeof formulaOf>
const usable = (list: { sets: unknown[] }[]) => list.length >= 2 && list.some(s => s.sets.length >= 2)

/** The sessions set by set: as estimated 1RMs when they can be, as reps when not. */
function setSessions(workouts: Workout[], id: string, repsOnly: boolean, formula: Formula) {
  if (!repsOnly && !isAssisted(id)) {
    const sessions = perSetSessions(workouts, id, { metric: 'e1rm', formula })
    if (usable(sessions)) return { metric: 'e1rm', sessions }
  }
  const sessions = perSetSessions(workouts, id, { metric: 'reps' })
  return usable(sessions) ? { metric: 'reps', sessions } : null
}

function perSetOf(workouts: Workout[], id: string, repsOnly: boolean, formula: Formula) {
  const read = setSessions(workouts, id, repsOnly, formula)
  if (!read) return null
  const { metric, sessions } = read
  const { lines, hidden } = perSetLines(sessions)
  const shown = new Set(lines.map(l => l.n))
  return {
    series: lines.map(l => ({
      n: l.n,
      points: l.points as ChartPoint[],
      color: SET_COLORS[l.n - 1] ?? '',
      label: t('Set {0}', l.n)
    })),
    anchors: sessions.map(s => ({
      t: s.t,
      d: s.d,
      y: Math.max(...s.sets.map(x => x.y)),
      note: s.sets
        .filter(x => shown.has(x.n))
        .map(x => x.n + ': ' + (repsOnly ? x.r : fmtNum(x.w) + '×' + x.r))
        .join(' · ')
    })),
    ns: lines.map(l => l.n),
    hidden,
    metric,
    drop: dropOffSet(sessions)
  }
}

function perSetNote({ drop, hidden, ns }: NonNullable<ReturnType<typeof perSetOf>>) {
  return [
    drop && t('Where you most often drop off: set {0} ({1} of {2} workouts)', drop.n, drop.count, drop.of),
    hidden > 0 && t('Only the first {0} sets are drawn.', ns.length)
  ]
    .filter(Boolean)
    .join(' · ')
}

// Per set (issue #145): one line per set number, to see which set you drop off on, often not
// the last. Offered once two sessions are logged and one of them has two sets or more.
// Memoised like the 1RM: LineChart drops its hover whenever `points` changes identity.
// Loaded work is drawn as each set's estimated 1RM, so straight sets at one weight still part
// where reps were lost. Reps instead for unloaded work, an assistance machine (where a 1RM
// reads backwards), or a history of sets all past the estimate's rep cap.
export function usePerSetChart({ S, XS, id, mode, repsOnly }: Lift, from: number): ProgressChart | null {
  const { workouts } = XS
  const formula = formulaOf(S)
  const perSet = useMemo(
    () => (mode === 'reps' ? perSetOf(workouts, id, repsOnly, formula) : null),
    [workouts, id, mode, repsOnly, formula]
  )
  // The same sessions cut to the range; a set number with nothing left in it drops out of the legend.
  const cut = useMemo(() => {
    if (!perSet) return null
    const series = perSet.series
      .map(s => ({ ...s, points: s.points.filter((p: ChartPoint) => p.t >= from) }))
      .filter(s => s.points.length)
    return { anchors: perSet.anchors.filter(p => p.t >= from), series }
  }, [perSet, from])
  if (!perSet || !cut) return null
  const inReps = perSet.metric === 'reps'
  return {
    metric: 'sets',
    value: 'sets',
    options: [{ value: 'sets', label: t('Per set') }],
    points: cut.anchors,
    line: { series: cut.series, unit: inReps ? t('reps') : XS.unit },
    caption: inReps
      ? t('Reps in each working set, one line per set number')
      : t('Estimated 1RM of each working set, one line per set number'),
    legend: cut.series.map(({ n }) => ({
      key: String(n),
      mark: 'dot' as const,
      color: SET_COLORS[n - 1],
      label: t('Set {0}', n)
    })),
    note: perSetNote(perSet)
  }
}

type Relative = ReturnType<typeof relativeSeries>

/** Which bases can be charted, and the one to use for the basis asked for. */
function relativeBasis(e1rm: Relative, top: Relative, asked: string) {
  const canE1rm = e1rm.length >= 2 && !e1rm.some(p => p.assisted)
  const canTop = top.length >= 2 && top.some(p => Math.abs(p.y - top[0]!.y) > 1e-9)
  const byTop = asked === 'top' ? canTop : !canE1rm
  return { any: canE1rm || canTop, both: canE1rm && canTop, byTop }
}

function relativeNote(shown: Relative, unit: string | undefined) {
  const first = shown[0]
  const last = shown.at(-1)
  if (!first || !last) return null
  return t(
    'Body weight over this period: {0} → {1}. Bodyweight and assisted exercises count your body weight as part of the load.',
    fmtNum(first.bw) + ' ' + unit,
    fmtNum(last.bw) + ' ' + unit
  )
}

// Progress against body weight: the lift's effective load (body weight included for bodyweight
// and assisted work) as a share of the body weight at the time, so it only rises when you got
// stronger for your size. Both bases are memoised on the same inputs as the 1RM, for the same reason.
// On a top-set basis a bare bodyweight exercise is a flat 100%, so that basis is only offered
// when it actually varies.
export function useRelativeChart({ XS, id, mode }: Lift, asked: string, from: number): ProgressChart | null {
  const { unit } = XS
  const e1rm = useMemo(() => (mode === 'reps' ? relativeSeries(XS, id, { basis: 'e1rm' }) : []), [XS, id, mode])
  const top = useMemo(() => (mode === 'reps' ? relativeSeries(XS, id, { basis: 'top' }) : []), [XS, id, mode])
  const { any, both, byTop } = relativeBasis(e1rm, top, asked)
  const all = byTop ? top : e1rm
  const shown = useMemo(() => all.filter(p => p.t >= from), [all, from])
  const points = useMemo(
    () =>
      shown.map(p => ({
        t: p.t,
        y: p.y * 100,
        d: p.d,
        note: (byTop ? '' : t('Est. 1RM') + ' ') + fmtNum(p.load) + ' ' + unit + ' @ ' + fmtNum(p.bw) + ' ' + unit
      })),
    [shown, byTop, unit]
  )
  if (!any) return null
  const bw = t('Bodyweight')
  return {
    metric: 'bodyweight',
    value: both ? (byTop ? 'bw-top' : 'bw-e1rm') : 'bodyweight',
    options: both
      ? [
          { value: 'bw-e1rm', label: bw + ' · ' + t('Est. 1RM') },
          { value: 'bw-top', label: bw + ' · ' + t('Top set') }
        ]
      : [{ value: 'bodyweight', label: bw }],
    points,
    line: { unit: '% BW' },
    caption: byTop
      ? t('Heaviest set as a share of body weight, per workout')
      : t('Estimated 1RM as a share of body weight, per workout'),
    best: fmtNum(Math.max(0, ...all.map(p => p.y * 100))) + ' % BW',
    note: relativeNote(shown, unit),
    noteWithLine: true
  }
}
