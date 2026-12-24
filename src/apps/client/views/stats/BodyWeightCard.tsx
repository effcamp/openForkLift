import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useWeighIns } from '../../store/gym-records.ts'
import { fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { bwSheet, goalSheet, weighInsSheet } from '../../sheets.tsx'
import LineChart from '../../components/LineChart.tsx'
import WeightRate from '../../components/WeightRate.tsx'
import { weightTrendPoints } from '../../lib/weight-trend.ts'
import { weighInAt } from '@forklift/core/bodyweight'
import { Button, Row, Segmented } from '../../components/ui.tsx'
import { scaleGlance } from '../../lib/scale-course.ts'
import type { State } from '@forklift/core/model'
import { rangeOptions, type WeighIn } from './common.ts'
import { DAY_MS } from '@forklift/core/time'

/** The range is the page's, so folding the card does not lose it. */
export function BodyWeightCard({ S, range, setRange }: { S: State; range: number; setRange: (days: number) => void }) {
  const weighIns = useWeighIns() as WeighIn[]
  const nav = useNavigate()
  const { bodyweight, bodyComp, bwDaily } = S
  const glance = useMemo(() => scaleGlance({ bodyweight, bodyComp, bwDaily }), [bodyweight, bodyComp, bwDaily])
  const now = Date.now()
  const bwPts = weighIns
    .filter(b => range === 0 || weighInAt(b) > now - range * DAY_MS)
    .map(b => ({ t: weighInAt(b), y: b.w, d: b.d }))
  const bwLine = useMemo(() => weightTrendPoints(weighIns), [weighIns])
  const bwTrend = bwPts.length ? bwLine.slice(-bwPts.length) : []
  return (
    <div className="card">
      <div className="row between bw-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{t('Body weight')}</h2>
        <div className="row" style={{ gap: 8 }}>
          <Button
            size="sm"
            icon="target"
            style={S.targetW ? { color: 'var(--gold-ink)' } : undefined}
            onClick={goalSheet}
          >
            {S.targetW ? fmtNum(S.targetW) : t('Goal')}
          </Button>
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>
            {t('Log')}
          </Button>
        </div>
      </div>
      <Segmented
        className="seg-range"
        of={t('Body weight')}
        value={range}
        onChange={setRange}
        options={rangeOptions()}
      />
      <div className="chart">
        <LineChart points={bwPts} trend={bwTrend} h={160} unit={S.unit} goal={S.targetW} ariaLabel={t('Body weight')} />
      </div>
      {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
      {weighIns.length > 0 && <WeightRate S={S} />}
      {/* every weigh-in, week by week with its average (Discord 'Weight') */}
      {weighIns.length > 0 && (
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={weighInsSheet}>
            {t('All weigh-ins')}
          </Button>
        </div>
      )}
      {glance !== null && (
        <Row
          className="bw-scale"
          title={t('Everything from your scale')}
          subtitle={glance || undefined}
          accessory="chevron"
          onClick={() => void nav('/stats/scale')}
        />
      )}
    </div>
  )
}
