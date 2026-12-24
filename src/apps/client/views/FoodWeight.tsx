// Food and weight (Stats → Body, and the weekly check-in): whether what you logged explains what the
// scale did, and everything that answer rests on: the weigh-ins with their trend and the scale's body
// fat, what you ate a day each week next to what you burn, each week's numbers, and the days left out.
// All of it comes from the diary and the weigh-ins; the only thing to do here is open a day to finish it.
import { useMemo, useState, type ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useFoodPrefs } from '../store/useFood.ts'
import { t, tn } from '@forklift/core/i18n'
import { fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { energyIn } from '@forklift/core/food-prefs'
import { instantAt } from '@forklift/core/time'
import { answerOf, changeText, fatText, leftOut, leftOutText, weekNote } from '../lib/food-weight.ts'
import { LB_PER_KG, kgToUnit, weightUnitOf, type WeightUnit } from '../lib/food-body.ts'
import { energyText } from '../lib/food-labels.ts'
import { foodWeightQuery } from '../lib/food-queries.ts'
import EnergyWeeks from '../components/EnergyWeeks.tsx'
import LineChart, { type ChartPoint } from '../components/LineChart.tsx'
import { ChartLegend } from '../components/StatBars.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { Button, Row, Section, Segmented } from '../components/ui.tsx'
import type { FatTrend, FoodWeightDay, PairWeek } from '@forklift/contract/food/types'
import './food.css'

const RANGES = () => [
  { value: 28, label: t('4W') },
  { value: 91, label: t('3M') },
  { value: 365, label: t('1Y') },
  { value: 0, label: t('All') }
]
const ROWS = 6

/** A value of some days as chart points at noon, in the unit shown. */
const pointsOf = (days: FoodWeightDay[], value: (d: FoodWeightDay) => number | null): ChartPoint[] =>
  days.flatMap(d => {
    const y = value(d)
    return y === null ? [] : [{ t: instantAt(d.date, '12:00'), y, d: d.date }]
  })

function WeightCard({ days, unit, goal }: { days: FoodWeightDay[]; unit: WeightUnit; goal: number | null }) {
  const { weighed, trend, fat } = useMemo(() => {
    const kg = (v: number | null) => (v === null ? null : kgToUnit(v, unit))
    const weighed = pointsOf(days, d => kg(d.weightKg))
    // the chart spans the weigh-ins: what lies outside them has nowhere to go
    const inside = (p: ChartPoint) => p.t >= (weighed[0]?.t ?? 0) && p.t <= (weighed.at(-1)?.t ?? 0)
    return {
      weighed,
      trend: pointsOf(days, d =>
        d.trendKg === null ? null : unit === 'lb' ? d.trendKg * LB_PER_KG : d.trendKg
      ).filter(inside),
      fat: pointsOf(days, d => d.fatTrendPct).filter(inside)
    }
  }, [days, unit])
  return (
    <div className="card">
      <h2>{t('Weight')}</h2>
      <div className="chart">
        <LineChart
          points={weighed}
          trend={trend}
          h={170}
          unit={unit}
          goal={goal}
          right={fat.length ? { points: fat, color: 'var(--fat-line)', unit: '%', label: t('Body fat trend') } : null}
          ariaLabel={t('Weight')}
        />
      </div>
      {weighed.length > 0 && (
        <ChartLegend
          items={[
            { mark: 'dot', color: 'var(--acc)', opacity: 0.45, label: t('Weigh-ins') },
            { color: 'var(--acc)', label: t('Trend') },
            ...(fat.length ? [{ color: 'var(--fat-line)', label: t('Body fat trend') }] : [])
          ]}
        />
      )}
    </div>
  )
}

function FoodCard({ weeks }: { weeks: PairWeek[] }) {
  const unit = useFoodPrefs().energyUnit
  const energy = (v: number | null) => (v === null ? null : Math.round(energyIn(v, unit)))
  const last = weeks.findLast(w => w.eaten !== null && w.done) ?? weeks.findLast(w => w.eaten !== null)
  if (!last || last.eaten === null) return null
  return (
    <div className="card">
      <h2>{t('Food a day')}</h2>
      <div className="chart">
        <EnergyWeeks
          weeks={weeks.map(w => ({
            from: w.from,
            eaten: energy(w.eaten),
            burn: energy(w.burn),
            weak: w.done && !w.counts
          }))}
          ariaLabel={t(
            'Food a day, week by week. In the week of {0}: {1}',
            fmtDate(last.from, true),
            energyText(last.eaten)
          )}
        />
      </div>
      <ChartLegend
        items={[
          { color: 'var(--acc)', label: t('Eaten, on full days') },
          ...(weeks.some(w => w.burn !== null) ? [{ color: 'var(--orange)', label: t('Burned') }] : []),
          ...(weeks.some(w => w.done && !w.counts)
            ? [{ color: 'var(--acc)', opacity: 0.3, label: t('Not compared') }]
            : [])
        ]}
      />
    </div>
  )
}

function WeekRow({ w, unit }: { w: PairWeek; unit: WeightUnit }) {
  const note = weekNote(w)
  return (
    <Row
      title={t('{0} to {1}', fmtDate(w.from, true), fmtDate(w.to, true))}
      subtitle={
        <>
          {w.eaten === null ? t('No full day') : t('{0} a day', energyText(w.eaten))}
          {w.estimated >= 0.2 && ' · ' + t('{0} % guessed', Math.round(w.estimated * 100))}
          <br />
          {note ?? t('{0} full days, {1} weigh-ins', w.fullDays, w.weighIns)}
        </>
      }
      value={
        <span className="fw-week">
          {w.changeKg !== null && <b>{changeText(w.changeKg, unit)}</b>}
          {w.expectedKg !== null && !w.settling && (
            <span className="muted small">{t('expected {0}', changeText(w.expectedKg, unit))}</span>
          )}
        </span>
      }
    />
  )
}

/** A section that shows its first rows, and the rest when asked. */
function More({ title, footer, children }: { title: string; footer: string; children: ReactElement[] }) {
  const [all, setAll] = useState(false)
  const items = children
  if (!items.length) return null
  return (
    <Section title={title} footer={footer}>
      {all ? items : items.slice(0, ROWS)}
      {!all && items.length > ROWS && (
        <Row title={t('Show all {0}', items.length)} accessory="chevron" onClick={() => setAll(true)} />
      )}
    </Section>
  )
}

function BodyFat({ fat, text, unit }: { fat: FatTrend; text: string; unit: WeightUnit }) {
  const mass = (kg: number) => t('about {0}', `${fmtNum(kgToUnit(kg, unit))} ${unit}`)
  const change = (kg: number | null) => (kg === null ? undefined : t('{0} in four weeks', changeText(kg, unit)))
  return (
    <Section
      title={t('Body fat')}
      footer={t(
        'From your scale. It measures weight and resistance and works out the rest, so the direction over weeks says something and a single reading does not.'
      )}
    >
      <Row title={text} />
      {fat.fatKg !== null && <Row title={t('Fat')} subtitle={change(fat.fatChangeKg)} value={mass(fat.fatKg)} />}
      {fat.leanKg !== null && (
        <Row title={t('Everything else')} subtitle={change(fat.leanChangeKg)} value={mass(fat.leanKg)} />
      )}
    </Section>
  )
}

// The answer: does the food log explain the scale.
function AnswerCard({
  answer,
  verdict
}: {
  answer: NonNullable<ReturnType<typeof answerOf>>
  verdict: { from: string; to: string; weeks: number } | null | undefined
}) {
  return (
    <div className="card fw-card">
      <b>{answer.title}</b>
      <p className="muted small">{answer.text}</p>
      {verdict && (
        <p className="muted small">
          {t('From {0} to {1}.', fmtDate(verdict.from, true), fmtDate(verdict.to, true))}{' '}
          {tn('{0} week counted.', '{0} weeks counted.', verdict.weeks)}
        </p>
      )}
    </div>
  )
}

// The days that did not count, each a tap away from its diary.
function DaysLeftOut({ days }: { days: FoodWeightDay[] }) {
  const nav = useNavigate()
  const out = leftOut(days)
  const empty = days.filter(d => d.kcal === null).length
  return (
    <More
      title={t('Days left out')}
      footer={
        empty
          ? tn('{0} more day has nothing logged.', '{0} more days have nothing logged.', empty)
          : t('Finish or explain a day on the diary and it counts.')
      }
    >
      {out.map(d => (
        <Row
          key={d.date}
          title={fmtDate(d.date, true)}
          subtitle={leftOutText(d)}
          value={energyText(d.kcal ?? 0)}
          accessory="chevron"
          onClick={() => void nav(`/food?date=${d.date}`)}
        />
      ))}
    </More>
  )
}

export default function FoodWeight() {
  const nav = useNavigate()
  const fromCheckIn = useSearchParams()[0].get('from') === 'checkin'
  const S = useStore(s => s.S)
  const unit = weightUnitOf(S)
  const { data, error, refetch } = useQuery(foodWeightQuery(todayISO()))
  const [range, setRange] = useState(91)
  const days = useMemo(() => (range ? data?.days.slice(-range) : data?.days) ?? [], [data, range])
  const start = days[0]?.date ?? ''
  const weeks = (data?.weeks ?? []).filter(w => w.to >= start)
  const answer = data && answerOf(data, unit)
  const fat = data && fatText(data)

  return (
    <div className="narrow food">
      <PageHeader
        back={fromCheckIn ? '/food/checkin' : '/stats'}
        from={fromCheckIn ? t('Weekly check-in') : t('Stats')}
        title={t('Food and weight')}
      />
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {data && answer && (
        <>
          <AnswerCard answer={answer} verdict={data.verdict} />
          {days.length > 0 && (
            <>
              <Segmented
                className="seg-range"
                of={t('Food and weight')}
                value={range}
                onChange={setRange}
                options={RANGES()}
              />
              <WeightCard days={days} unit={unit} goal={S.targetW ?? null} />
              <FoodCard weeks={weeks} />
            </>
          )}
          <More
            title={t('Week by week')}
            footer={t(
              'A week is compared with four full days and two weigh-ins. Expected is what you ate against what you burned, as known before that week.'
            )}
          >
            {[...weeks].reverse().map(w => (
              <WeekRow key={w.from} w={w} unit={unit} />
            ))}
          </More>
          {data.fat && fat && <BodyFat fat={data.fat} text={fat} unit={unit} />}
          <DaysLeftOut days={days} />
          <Button variant="plain" onClick={() => void nav('/food/how?from=weight')}>
            {t('How this is calculated')}
          </Button>
        </>
      )}
    </div>
  )
}
