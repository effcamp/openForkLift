import { useMemo } from 'react'
import { useWeighIns } from '../../store/gym-records.ts'
import { lastBW, workoutDay, lifetimeVolume } from '@forklift/core/history'
import { fmtNum, fmtVol, todayISO } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import { lifetimeTotals, likenessOf } from '../../lib/lifetime.ts'
import { LB_KG } from '@forklift/core/units'
import { bwDeltaColor } from '../../sheets.tsx'
import { weighInAt } from '@forklift/core/bodyweight'
import { isOn } from '@forklift/core/modules'
import type { State, Workout } from '@forklift/core/model'
import type { WeighIn } from './common.ts'
import { DAY_MS } from '@forklift/core/time'

/** How the body weight moved in the last 30 days. */
function WeightTile({ S }: { S: State }) {
  const weighIns = useWeighIns() as WeighIn[]
  const now = Date.now()
  const bw30 = weighIns.filter(b => weighInAt(b) > now - 30 * DAY_MS)
  const bwDelta30 = bw30.length > 1 ? bw30[bw30.length - 1]!.w - bw30[0]!.w : null
  return (
    <div className="tile">
      <div className="l">{t('Weight 30d')}</div>
      <div
        className="v"
        style={{
          color: bwDelta30 === null ? 'inherit' : bwDeltaColor(bwDelta30, (lastBW(S) || {}).w || 0)
        }}
      >
        {bwDelta30 === null ? '–' : (bwDelta30 > 0 ? '+' : '') + fmtNum(bwDelta30) + ' ' + S.unit}
      </div>
    </div>
  )
}

/** Everything ever lifted (Discord): imports included, warm-ups only when the profile counts them
    (#719). With the rest of the all-time sums under it (Discord, 10-22), and a size to picture. */
function LifetimeTile({ S }: { S: State }) {
  const lifetime = lifetimeVolume(S)
  const totals = useMemo(() => lifetimeTotals(S), [S.workouts]) // eslint-disable-line react-hooks/exhaustive-deps
  const likeness = likenessOf(S.unit === 'lb' ? lifetime * LB_KG : lifetime)
  if (!(lifetime > 0)) return null
  return (
    <div className="tile wide" data-lifetime-volume>
      <div className="l">{t('Lifted in total')}</div>
      <div className="v">{fmtVol(Math.round(lifetime), S.unit ?? 'kg')}</div>
      <div className="small muted lifetime-sub" data-lifetime-totals>
        {[
          tn('{0} workout', '{0} workouts', totals.workouts),
          tn('{0} set', '{0} sets', totals.sets),
          ...(totals.hours >= 1 ? [t('{0} h', fmtNum(Math.round(totals.hours)))] : [])
        ].join(' · ')}
      </div>
      {likeness && <div className="small lifetime-like">{likeness}</div>}
    </div>
  )
}

/** The headline numbers as one divided card: three across, the lifetime total under them at
    full width (a few hundred sessions make a long number). */
export function TotalsCard({ S }: { S: State }) {
  const bodyOn = isOn(S, 'body')
  const workouts = S.workouts
  const monthW = workouts.filter((w: Workout) => workoutDay(w)?.slice(0, 7) === todayISO().slice(0, 7)).length
  return (
    <div className={'kpis' + (bodyOn ? '' : ' two')} data-tour="stats-tiles">
      <div className="tile">
        <div className="l">{t('Workouts')}</div>
        <div className="v">{workouts.length}</div>
      </div>
      <div className="tile">
        <div className="l">{t('This month')}</div>
        <div className="v">{monthW}</div>
      </div>
      {bodyOn && <WeightTile S={S} />}
      <LifetimeTile S={S} />
    </div>
  )
}
