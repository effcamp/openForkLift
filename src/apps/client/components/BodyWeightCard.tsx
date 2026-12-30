// Your body weight and body fat: the latest of each, both over time, and the ways on. Home and Stats show this one card, the
// same on both, down to the days chosen (issue #596).
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import { weighInAt, weightMoved } from '@forklift/core/bodyweight'
import { hasScaleValues } from '@forklift/core/scale-course'
import { useMeasurements, useWeighIns } from '../store/gym-records.ts'
import { useWeightRange } from '../store/useWeightRange.ts'
import { bodyFatDays, withinDaysOf, type DayPoint } from '../lib/body-fat.ts'
import { courseText, dayText } from '../lib/scale-course.ts'
import { weightTrendPoints } from '../lib/weight-trend.ts'
import { bwDeltaColor, bwSheet, goalSheet, weighInsSheet } from '../sheets.tsx'
import { rangeOptions, rangeStart, type WeighIn } from '../views/stats/common.ts'
import CardHead from './CardHead.tsx'
import Icon from './Icon.tsx'
import LineChart, { type PickedDay } from './LineChart.tsx'
import WeightRate from './WeightRate.tsx'
import { Button, Row, Segmented } from './ui.tsx'

/** `from`: the page it is on, which the scale's page goes back to. Nothing on the card depends on it. */
export default function BodyWeightCard({ S, from }: { S: State; from: 'home' | 'stats' }) {
  const nav = useNavigate()
  const { bodyweight, bodyComp, bwDaily } = S
  const measurements = useMeasurements()
  const log = useWeighIns() as (WeighIn & { ins?: unknown })[]
  // An old copy can have a day without a weight.
  const weighIns = useMemo(() => log.filter(b => b.w > 0), [log])
  const points = useMemo(() => weighIns.map(b => ({ t: weighInAt(b), y: b.w, d: b.d, ins: b.ins })), [weighIns])
  const fat = useMemo(() => bodyFatDays(points, measurements, bodyComp), [points, measurements, bodyComp])
  const isWeighed = weighIns.length > 0
  const hasScale = useMemo(() => hasScaleValues({ bodyweight, bodyComp, bwDaily }), [bodyweight, bodyComp, bwDaily])
  return (
    <div className="card">
      <CardHead
        icon="scale"
        tint="var(--teal)"
        title={t('Body weight')}
        titleProps={{ role: 'heading', 'aria-level': 2 }}
        action={
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>
            {t('Log')}
          </Button>
        }
      />
      {isWeighed ? (
        <Weighed S={S} weighIns={weighIns} points={points} fat={fat} />
      ) : (
        <>
          <div className="muted small">{t('No weigh-ins yet. Log your weight to start the curve.')}</div>
          <LastFat fat={fat} />
        </>
      )}
      <div className="row between" style={{ marginTop: 4 }}>
        <Button
          size="sm"
          variant="ghost"
          icon="target"
          className="bw-goal"
          style={S.targetW ? { color: 'var(--gold-ink)' } : undefined}
          aria-label={S.targetW ? t('Goal') + ' ' + fmtNum(S.targetW) : undefined}
          onClick={goalSheet}
        >
          {S.targetW ? fmtNum(S.targetW) : t('Goal')}
        </Button>
        {/* every weigh-in, week by week with its average (Discord 'Weight') */}
        {isWeighed && (
          <Button
            size="sm"
            variant="ghost"
            trailingIcon="chevronRight"
            data-tour="home-weighins"
            onClick={weighInsSheet}
          >
            {t('All weigh-ins')}
          </Button>
        )}
      </div>
      {/* No numbers here: that page goes by the trend of each, and the body fat above is the last one measured. */}
      {hasScale && (
        <Row
          className="bw-scale"
          title={t('Everything from your scale')}
          subtitle={t('Each value and its trend')}
          accessory="chevron"
          onClick={() => void nav(from === 'home' ? '/stats/scale?from=home' : '/stats/scale')}
        />
      )}
    </div>
  )
}

/** The last body fat, and its day where that is not the weight's (`beside`). The dot is the colour of its line in the chart. */
function LastFat({ fat, beside }: { fat: readonly DayPoint[]; beside?: string }) {
  const last = fat.at(-1)
  if (!last) return null
  return (
    <div className="small row bw-fat">
      <i aria-hidden="true" />
      <span>
        {t('Body fat')} {courseText('fat', last.y, 'kg')}
      </span>
      {last.d !== beside && <span className="dim bw-dated">{dayText(last.d)}</span>}
    </div>
  )
}

/** All that takes a weigh-in: the latest values, the days to show, the chart and the weekly rate. */
function Weighed({
  S,
  weighIns,
  points,
  fat
}: {
  S: State
  weighIns: readonly WeighIn[]
  points: readonly DayPoint[]
  fat: readonly DayPoint[]
}) {
  const { range, setRange } = useWeightRange()
  const trend = useMemo(() => weightTrendPoints(weighIns), [weighIns])
  const shown = useMemo(() => {
    const start = rangeStart(range)
    const days = points.filter(p => p.t > start)
    return { points: days, trend: days.length ? trend.slice(-days.length) : [], fat: withinDaysOf(days, fat) }
  }, [points, trend, fat, range])
  const [picked, setPicked] = useState<PickedDay | null>(null)
  // Kept while a finger moves over it: only the values above it change then.
  const chart = useMemo(
    () => (
      <div className="chart">
        <LineChart
          points={shown.points}
          trend={shown.trend}
          h={160}
          unit={S.unit}
          goal={S.targetW}
          right={
            shown.fat.length ? { points: shown.fat, color: 'var(--fat-line)', unit: '%', label: t('Body fat') } : null
          }
          ariaLabel={shown.fat.length ? t('Body weight and body fat') : t('Body weight')}
          onPick={setPicked}
        />
      </div>
    ),
    [shown, S.unit, S.targetW]
  )
  const last = weighIns.at(-1)
  if (!last) return null
  return (
    <>
      {/* The two share one place, and the latest keeps its room there, so nothing below moves. */}
      <div className={'bw-top' + (picked ? ' is-picked' : '')}>
        <Latest S={S} last={last} before={weighIns.at(-2)} fat={fat} />
        {picked && <Picked S={S} day={picked} withFat={fat.length > 0} />}
      </div>
      <Segmented
        className="seg-range bw-range"
        of={t('Body weight')}
        value={range}
        onChange={setRange}
        options={rangeOptions()}
      />
      {shown.points.length ? (
        chart
      ) : (
        <p className="muted small bw-none">
          {t('No weigh-in in this time. The last one was on {0}.', dayText(last.d))}
        </p>
      )}
      {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
      <WeightRate S={S} />
    </>
  )
}

const Big = ({ w, unit }: { w: number | null; unit: string | undefined }) => (
  <div className="big">
    {w === null ? '–' : fmtNum(w)}{' '}
    <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>
      {unit}
    </span>
  </div>
)

/** The last weigh-in, what it changed, the last body fat and what is left to the goal. */
function Latest({
  S,
  last,
  before,
  fat
}: {
  S: State
  last: WeighIn
  before: WeighIn | undefined
  fat: readonly DayPoint[]
}) {
  const delta = weightMoved(last.w, before?.w ?? last.w)
  return (
    <div className="bw-latest">
      <div className="row bw-now">
        <Big w={last.w} unit={S.unit} />
        {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
        {delta !== 0 && (
          <span className="small row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, last.w) }}>
            <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />
            {fmtNum(Math.abs(delta))}
          </span>
        )}
        <span className="dim small bw-dated">{dayText(last.d)}</span>
      </div>
      <LastFat fat={fat} beside={last.d} />
      {S.targetW && <GoalLine S={S} w={last.w} />}
    </div>
  )
}

/** The day picked on the chart, line for line where the latest is. What it has no value for says so, with a dash. */
function Picked({ S, day, withFat }: { S: State; day: PickedDay; withFat: boolean }) {
  // The year in place of the weekday: both do not fit beside the weight in large text.
  const isThisYear = day.d.slice(0, 4) === todayISO().slice(0, 4)
  return (
    <div className="bw-picked">
      <div className="row bw-now">
        <Big w={day.y} unit={S.unit} />
        <div className="small bw-dated">
          <b>{fmtDate(day.d, isThisYear, !isThisYear)}</b>
          {day.trend !== undefined && (
            <span>
              {t('Trend')} {fmtNum(Math.round(day.trend * 10) / 10)}
            </span>
          )}
        </div>
      </div>
      {withFat && (
        <div className="small row bw-fat">
          <i aria-hidden="true" />
          <span>
            {t('Body fat')} {day.right === undefined ? '–' : courseText('fat', day.right, 'kg')}
          </span>
        </div>
      )}
      {S.targetW && <GoalLine S={S} />}
    </div>
  )
}

/** `w`: the weight it says the way from; without one, the goal alone. */
function GoalLine({ S, w }: { S: State; w?: number }) {
  const goal = S.targetW ?? 0
  return (
    <div className="small row" style={{ color: 'var(--gold-ink)', marginTop: 4, gap: 5 }}>
      <Icon name="target" style={{ fontSize: 'var(--fs-footnote)' }} />
      <span>
        {t('Goal')} {fmtNum(S.targetW)} {S.unit}
        {w !== undefined && ' · ' + toGoal(goal, w, S.unit)}
      </span>
    </div>
  )
}

const toGoal = (goal: number, w: number, unit = '') =>
  Math.abs(goal - w) < 0.05
    ? t('reached!')
    : t(goal > w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(goal - w)) + ' ' + unit)
