import { EXIDX, matchExercise } from '@forklift/core/exercises'
import { fmtNum, exerciseNameText } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import LineChart from '../../../components/LineChart.tsx'
import { ChartLegend } from '../../../components/StatBars.tsx'
import { Segmented, SelectRow } from '../../../components/ui.tsx'
import type { State } from '@forklift/core/model'
import type { ReactNode } from 'react'
import { rangeOptions } from '../common.ts'
import {
  effortChart,
  type ProgressChart,
  sessionEffort,
  topChart,
  useE1rmChart,
  useMaxRepsChart,
  usePerSetChart,
  useRelativeChart
} from './charts.ts'
import { type Lift, liftOf, loggedExercises, metricReader, rankedLifts, sessionsOf } from './lift.ts'
import { RecentDays } from './RecentDays.tsx'
import type { ProgressPick } from './use-progress-pick.ts'

/** The chart, its caption with the best, and what there is to say about it. */
function Chart({ chart, range }: { chart: ProgressChart; range: number }) {
  const { points, line, caption, best, legend, note, noteWithLine } = chart
  // A line needs two workouts. A range that holds fewer says so, instead of a lone dot or an empty box.
  const tooShort = range !== 0 && points.length < 2
  // The chart is named for the curve the picker says it is, so the name and the choice cannot drift apart.
  const name = chart.options.find(o => o.value === chart.value)?.label
  return (
    <>
      <div className="chart">
        {tooShort ? (
          <div className="empty small">{t('Fewer than two workouts in this period. Pick a longer one.')}</div>
        ) : (
          <LineChart points={points} h={150} {...line} ariaLabel={name} />
        )}
      </div>
      {!tooShort && !!legend?.length && <ChartLegend className="ex-legend" items={legend} />}
      <div className="small ex-cap">
        <span className="dim">{caption}</span>
        {best && (
          <>
            {' '}
            · {t('Best:')} <b>{best}</b>
          </>
        )}
      </div>
      {note && !(tooShort && noteWithLine) && <div className="small dim ex-note">{note}</div>}
    </>
  )
}

/** The picked exercise: the Chart menu, the range, the chart and the last days. */
function LiftProgress({ lift, pick, exercise }: { lift: Lift; pick: ProgressPick; exercise: ReactNode }) {
  const { metric, pickMetric, relBasis, range, setRange, from } = pick
  const sessions = sessionsOf(lift)
  const effort = sessionEffort(lift, sessions)
  const top = topChart(lift, sessions, effort, from)
  // In the order of the menu (stats redesign): the metrics were a segmented control of five or six
  // options that ran past the card ("Bod…") with a second one under it for the body weight basis.
  // Now it is one row that opens a sheet, and the basis is two entries of the same list.
  const charts = [
    top,
    usePerSetChart(lift, from),
    useE1rmChart(lift, from),
    effortChart(lift, sessions, effort, from),
    useMaxRepsChart(lift, from),
    useRelativeChart(lift, relBasis, from)
  ].filter(c => c !== null)
  const chart = charts.find(c => c.metric === metric) ?? top
  const options = charts.flatMap(c => c.options)
  return (
    <>
      {/* What to chart, as one grouped list: the exercise, then the chart of it. */}
      <div className="sect-b ex-pick">
        {exercise}
        {options.length > 1 && (
          <SelectRow title={t('Chart')} value={chart.value} onChange={pickMetric} options={options} />
        )}
      </div>
      <Segmented
        className="seg-range"
        of={t('Exercise progress')}
        value={range}
        onChange={setRange}
        options={rangeOptions()}
      />
      <Chart chart={chart} range={range} />
      <RecentDays lift={lift} points={sessions.points} />
    </>
  )
}

export function ProgressCard({ S, pick }: { S: State; pick: ProgressPick }) {
  const { exId, setExId } = pick
  const read = metricReader(S)
  const logged = loggedExercises(S.workouts)
  const { ids, current } = rankedLifts(S, read, logged)
  const id = exId && ids.includes(exId) ? exId : ids[0]
  const labelOf = (id: string) => {
    const cur = current[id]!
    const known = EXIDX[id]
    const name = known ? exerciseNameText(known) : logged.nameOf(id)
    return name + (cur.mx ? ' · ' + fmtNum(cur.shown ?? cur.mx) + ' ' + cur.unit : '')
  }
  return (
    <div className="card" data-tour="stats-records">
      <h2>{t('Exercise progress')}</h2>
      {id ? (
        <LiftProgress
          lift={liftOf(S, id, read)}
          pick={pick}
          exercise={
            <SelectRow
              title={t('Exercise')}
              sheetTitle={t('Exercise progress')}
              value={id}
              onChange={v => setExId(v)}
              stackedValue
              options={ids.map(value => ({ value, label: labelOf(value) }))}
              search={{
                placeholder: t('Search…'),
                label: t('Search…'),
                emptyLabel: t('No match'),
                match: (option, query) => matchExercise(logged.matcherOf(option.value), query)
              }}
            />
          }
        />
      ) : (
        <div className="muted small">{t('Finish your first workout and your progress curves will show up here.')}</div>
      )}
    </div>
  )
}
