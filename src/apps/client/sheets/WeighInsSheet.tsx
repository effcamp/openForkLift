import { useMemo } from 'react'
import { useStore } from '../store/useStore.ts'
import { fmtDate, fmtNum, weekStartOf } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import LineChart from '../components/LineChart.tsx'
import Icon from '../components/Icon.tsx'
import { readingsOf, allReadings, dailyModeOf, type Reading } from '@forklift/core/weigh-ins'
import { saidWith } from '@forklift/core/scale-log'
import { hubName, saidBy, saidLines } from '../lib/scale-course.ts'
import { weightUnitOf } from '../lib/food-body.ts'
import { useScalePerson } from '../lib/scale-person.ts'
import { weeklyWeights } from '@forklift/core/bodyweight'
import { bwDeltaColor } from './GoalSheet.tsx'
import { WeighInRow } from './WeighInRow.tsx'
import { ui } from './shared.ts'
import { isDay, noonOf } from '@forklift/core/time'

/* ============================ weigh-ins ============================ */
// Every weigh-in, week by week (Discord 'Weight'): each week under its mean and how far that
// moved from the week before, the numbers behind the curve on the card. The chart plots the
// weekly means, since the swing from one morning to the next is what makes a single weigh-in
// hard to read. The weeks start on the profile's first day of the week. A day with several
// weigh-ins (#859) lists them all with their times, under the day's value. One from a scale opens to all it said (#587).
function WeighIns() {
  const st = useStore(s => s.S)
  const ws = weekStartOf(st)
  const weeks = useMemo(() => weeklyWeights(st.bodyweight, ws), [st.bodyweight, ws])
  const points = useMemo(
    () =>
      [...weeks]
        .reverse()
        .filter(w => isDay(w.key))
        .map(w => ({ t: noonOf(w.key), y: Math.round(w.avg * 100) / 100, d: w.key })),
    [weeks]
  )
  const n = useMemo(() => allReadings(st.bodyweight).length, [st.bodyweight])
  const mode = dailyModeOf(st)
  const { person } = useScalePerson()
  const heightCm = Number(st.heightCm) || person?.heightCm
  const { bodyweight, bodyComp, weighInsGone } = st
  const unit = weightUnitOf(st)
  const all = useMemo(
    () => saidWith({ bodyweight, bodyComp, weighInsGone, unit }),
    [bodyweight, bodyComp, weighInsGone, unit]
  )
  const hub = useMemo(() => hubName(bodyComp), [bodyComp])
  const saidOf = (r: Reading) => {
    const said = all.get(r.id)
    return said && (() => ({ lines: saidLines(r, said, unit, heightCm), from: saidBy(said, hub) }))
  }
  if (!n)
    return (
      <>
        <h3>{t('Weigh-ins')}</h3>
        <div className="empty">
          <div className="ico">
            <Icon name="scale" />
          </div>
          {t('No weigh-ins yet. Log your weight to start the curve.')}
        </div>
      </>
    )
  return (
    <>
      <h3 style={{ marginBottom: 2 }}>{t('Weigh-ins')}</h3>
      <div className="muted small" style={{ marginBottom: 10 }}>
        {tn('{0} weigh-in', '{0} weigh-ins', n)}
      </div>
      <div className="chart">
        <LineChart points={points} h={140} unit={st.unit} goal={st.targetW} ariaLabel={t('Weigh-ins')} />
      </div>
      <div className="small dim" style={{ marginTop: 6 }}>
        {t('Weekly average')}
      </div>
      {weeks.map(w => {
        // Only a change the display can show: at one decimal, 0.02 kg is "0", and an arrow over a
        // zero says something moved when, as far as the screen goes, nothing did.
        const moved = w.delta != null && fmtNum(Math.abs(w.delta)) !== fmtNum(0)
        return (
          <div key={w.key} data-week={w.key}>
            <div className="row between" style={{ margin: '16px 2px 4px', gap: 8 }}>
              <span className="small" style={{ fontWeight: 600 }}>
                {t('Week of {0}', fmtDate(w.key))}
              </span>
              <span className="small row" style={{ gap: 8 }}>
                {moved && (
                  <span className="row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(w.delta, w.avg) }}>
                    <Icon name={w.delta! > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />
                    {fmtNum(Math.abs(w.delta!))}
                  </span>
                )}
                <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                  {t('Average {0}', fmtNum(w.avg) + ' ' + st.unit)}
                </span>
              </span>
            </div>
            <div className="list" style={{ gap: 0 }}>
              {w.entries.map(b => {
                const rs = readingsOf(b)
                if (rs.length <= 1)
                  return rs.map(r => (
                    <WeighInRow key={b.d + '|' + r.id} d={b.d} r={r} unit={st.unit} said={saidOf(r)} confirm />
                  ))
                return (
                  <div key={b.d} data-day={b.d}>
                    <div className="row between bw-day">
                      <span className="small muted">{fmtDate(b.d, true)}</span>
                      <span className="small dim">{dailyLabel(mode, fmtNum(b.w) + ' ' + st.unit)}</span>
                    </div>
                    {rs.map(r => (
                      <WeighInRow
                        key={b.d + '|' + r.id}
                        d={b.d}
                        r={r}
                        unit={st.unit}
                        said={saidOf(r)}
                        confirm
                        dayShown={false}
                      />
                    ))}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </>
  )
}
// The line over a day with several weigh-ins: which one the day's value is.
const dailyLabel = (mode: string, w: string) =>
  mode === 'avg' ? t('Day average {0}', w) : mode === 'last' ? t('Last value {0}', w) : t('Morning value {0}', w)
export const weighInsSheet = () => ui().openSheet(() => <WeighIns />)
