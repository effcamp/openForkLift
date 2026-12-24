// The resting heart rate over months (issue #603, docs/HEALTH_DATA.md "Heart rate zones"): every day a dot and the
// average of a week as the line, broken where nothing was measured. It says what was measured, not whether it is good.
import { useMemo, useState } from 'react'
import { fmtAgo, fmtDate, fmtNum } from '@forklift/core/format'
import type { RestingPoint } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { addDays, noonOf } from '@forklift/core/time'
import { askHeartAgain, useResting } from '../lib/heart-zones.ts'
import { useToday } from '../lib/today.ts'
import { rangeOptions } from '../views/stats/common.ts'
import LineChart, { type ChartPoint } from './LineChart.tsx'
import { LoadError } from './PageHeader.tsx'
import { ChartLegend } from './StatBars.tsx'
import { Segmented } from './ui.tsx'

/** The beats that fill the height at least: a beat or two up or down is no cliff. */
const LEAST_SPAN = 12
const bpm = (v: number) => t('{0} bpm', fmtNum(Math.round(v)))

/** The latest average, and where its line was in the days shown. Until there is one, the latest day. */
function Said({ all, shown, today }: { all: RestingPoint[]; shown: RestingPoint[]; today: string }) {
  const last = all.findLast(p => p.line !== null) ?? all.at(-1)
  if (!last) return null
  const day = (d: string) => fmtDate(d, true, d.slice(0, 4) !== today.slice(0, 4))
  const own = shown.flatMap(p => (p.app === last.app && p.line !== null ? [Math.round(p.line)] : []))
  const [low, high] = [Math.min(...own), Math.max(...own)]
  const now = last.line
  return (
    <>
      <div className="hz-head">
        <h2>{t('Resting heart rate')}</h2>
        <b>{bpm(now ?? last.bpm)}</b>
      </div>
      <p className="muted small">
        {now === null ? t('Measured on {0}.', day(last.day)) : t('Average of the 7 days up to {0}.', day(last.day))}{' '}
        {!shown.length
          ? t('Nothing was measured in the time picked here.')
          : own.length > 1 &&
            (low === high
              ? t('It stayed at {0} in this time.', bpm(low))
              : t('In this time it was between {0} and {1}.', fmtNum(low), bpm(high)))}
      </p>
    </>
  )
}

/** `alone`: the page has already said that there is no heart rate, so without any here there is nothing to add. */
export default function RestingCard({ alone = false }: { alone?: boolean }) {
  const today = useToday()
  const { points: all, error, from } = useResting()
  const [range, setRange] = useState(365)
  const begin = range ? addDays(today, -range) : ''
  const shown = useMemo(() => all?.filter(p => p.day >= begin) ?? [], [all, begin])
  const { days, line } = useMemo(() => {
    const at = (p: RestingPoint) => ({ t: noonOf(p.day), d: p.day })
    const some = shown.some(p => p.line !== null)
    return {
      // Without a line, the dots alone: nothing is known between them.
      days: shown.map((p): ChartPoint => ({ ...at(p), y: p.bpm, ...(!some && { hole: true, m: 0 }) })),
      line: shown.flatMap((p): ChartPoint[] =>
        p.line === null ? [] : [{ ...at(p), y: p.line, part: p.app, hole: p.hole }]
      )
    }
  }, [shown])
  if (!all) return error && !alone ? <LoadError error={error} retry={askHeartAgain} /> : null
  if (!all.length)
    return alone ? null : (
      <div className="card">
        <h2>{t('Resting heart rate')}</h2>
        <p className="muted small">
          {t('There is none on your server. Your watch app has to save it to Health Connect.')}
        </p>
      </div>
    )
  return (
    <div className="card hz-rest">
      <Said all={all} shown={shown} today={today} />
      <Segmented
        className="seg-range"
        of={t('Resting heart rate')}
        value={range}
        onChange={setRange}
        options={rangeOptions().filter(o => o.value !== 30)}
      />
      {shown.length > 0 && (
        <>
          <div className="chart">
            <LineChart
              points={days}
              trend={line}
              h={180}
              unit={t('bpm')}
              color="var(--heart)"
              least={LEAST_SPAN}
              ariaLabel={t('Resting heart rate')}
            />
          </div>
          <ChartLegend
            items={[
              { mark: 'dot', color: 'var(--heart)', opacity: 0.45, label: t('One day') },
              ...(line.length > 1 ? [{ color: 'var(--heart)', label: t('Trend, the average of 7 days') }] : [])
            ]}
          />
        </>
      )}
      {new Set(line.map(p => p.part)).size > 1 && (
        <p className="muted small hz-rest-note">
          {t(
            'What is fainter comes from another app, which works it out in its own way. So a step between the two is not your heart, and the numbers above are only of the brighter line.'
          )}
        </p>
      )}
      {from && (
        <p className="muted small hz-rest-note">{t('Your server did not answer. This was read {0}.', fmtAgo(from))}</p>
      )}
    </div>
  )
}
