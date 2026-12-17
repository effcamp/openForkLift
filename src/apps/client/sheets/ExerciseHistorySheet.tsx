import { Fragment, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { exView } from '@forklift/core/ex-unit'
import { exOr, isAssisted } from '@forklift/core/exercises'
import { fmtDate, fmtNum, fmtVol } from '@forklift/core/format'
import { setLabel } from '@forklift/core/history'
import { t, tn, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import LineChart from '../components/LineChart.tsx'
import Icon from '../components/Icon.tsx'
import { Segmented } from '../components/ui.tsx'
import { isGymSplit, placesOf, onlyPlace } from '@forklift/core/gym-split'
import { formulaOf } from '@forklift/core/onerm'
import { exerciseHistory, type HistorySession } from '../lib/exercise-history.ts'
import { relativeSeries } from '../lib/relative-strength.ts'
import { currentDbLoad } from '@forklift/core/dumbbells'
import { speedUnitOf } from '@forklift/core/speed'
import { savedEntryRecords, repRecordTable, liveRecordsOn } from '../lib/set-records.ts'
import { RecordBadge } from '../components/SetRecord.tsx'
import { ui } from './shared.ts'

/* ============================ exercise history ============================ */
// What you did on this exercise before, reachable mid-workout (issue #43): the curve first,
// then the last sessions set by set, so the question "what did I do last month" is answered
// without leaving the workout for Stats. Derived once per log change — the sheet re-renders on
// every store tick while a session runs, and LineChart drops its hover whenever `points`
// changes identity, so a series rebuilt per render would lose the tooltip under your finger.
function ExerciseHistory({ exId }: { exId: string }) {
  // The exercise's sets, chart, best and 1RM in its own weight unit (#657); the volume line of a
  // session is this exercise's own, so it follows the same unit.
  const full = exView(
    useStore(s => s.S),
    exId
  )
  // An exercise kept per gym (#988) can show one gym or brand at a time, or all of them.
  const places = useMemo(() => (isGymSplit(full, exId) ? placesOf(full, exId) : []), [full.workouts, full.exGym, exId])
  const [place, setPlace] = useState('')
  const placeOn = places.some(p => p.key === place) ? place : ''
  const st = useMemo(() => onlyPlace(full, exId, placeOn), [full, exId, placeOn])
  const ex = exOr(exId)
  const h = useMemo(() => exerciseHistory(st, exId), [st.workouts, exId, st.volumeWarmups])
  const [curve, setCurve] = useState('top')
  // Against body weight, as in Stats: the estimated 1RM (body weight included for bodyweight and
  // assisted work) as a % of the body weight then. Only for rep work, and only once two sessions
  // have a body weight to compare with.
  const formula = formulaOf(st)
  // The 1RM estimate refuses sets above ~12 reps (core/onerm.ts REP_CAP), so a calf raise or a leg
  // press done for 15-20 has none; its curve then follows the heaviest set instead (as Stats does),
  // when that one varies. An assistance machine has no 1RM either, and is always the heaviest set.
  const { pts: rel, top: relTop } = useMemo(() => {
    if (h.metric !== 'weight' && h.metric !== 'reps') return { pts: [], top: false }
    const toPct = (p: { t: number; d: string; y: number; assisted?: boolean }) => ({
      t: p.t,
      d: p.d,
      y: p.y * 100,
      assisted: p.assisted
    })
    const est = relativeSeries(st, exId, { basis: 'e1rm', formula })
    if (est.length >= 2) return { pts: est.map(toPct), top: est.some(p => p.assisted) }
    const top = relativeSeries(st, exId, { basis: 'top', formula })
    const varies = top.length >= 2 && top.some(p => Math.abs(p.y - top[0]!.y) > 1e-9)
    return varies ? { pts: top.map(toPct), top: true } : { pts: [], top: false }
  }, [st.workouts, st.bodyweight, st.dbLoad, exId, h.metric, formula])
  const canRel = rel.length >= 2
  const onRel = curve === 'bodyweight' && canRel
  const onE1 = !onRel && curve === 'e1rm' && h.e1rmPoints.length > 0
  const unit =
    h.metric === 'weight'
      ? st.unit
      : h.metric === 'reps'
        ? t('reps')
        : h.metric === 'sec'
          ? 's'
          : h.metric === 'm'
            ? 'm'
            : t('min')
  const e1Best = useMemo(() => Math.max(0, ...h.e1rmPoints.map(p => p.y)), [h])
  const relBest = useMemo(() => Math.max(0, ...rel.map(p => p.y)), [rel])
  const curveOpts: { value: string; label: string }[] = []
  if (h.e1rmPoints.length > 0 && h.metric === 'weight')
    curveOpts.push({ value: 'top', label: t('Top set') }, { value: 'e1rm', label: t('Est. 1RM') })
  if (canRel) {
    if (!curveOpts.length) curveOpts.push({ value: 'top', label: h.metric === 'reps' ? t('Max reps') : t('Top set') })
    curveOpts.push({ value: 'bodyweight', label: t('Bodyweight') })
  }
  if (!h.total)
    return (
      <>
        <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
        <div className="empty">
          <div className="ico">
            <Icon name="history" />
          </div>
          {t('No sessions logged yet')}
        </div>
      </>
    )
  // Records per rep count (gm-live 1.4.5, lib/set-records.ts): the heaviest for 1 to 12 reps with
  // its date, and greyed beside it what the best estimated 1RM says is possible for that many.
  const repTable = h.metric === 'weight' ? repRecordTable(st, exId, { as: currentDbLoad(st, exId), formula }) : []
  // The trophies each set of a session earned, against the sessions before it.
  const recsOf = (s: HistorySession) => {
    if (!liveRecordsOn(st)) return []
    const wk = st.workouts.find(x => x.id != null && x.id === s.id)
    return wk && s.mode === 'reps'
      ? savedEntryRecords(st, wk, { id: exId, sets: s.sets }, { as: currentDbLoad(st, exId), formula })
      : []
  }
  const tail = (s: HistorySession) =>
    [
      s.volume! > 0 && t('Volume') + ' ' + fmtVol(s.volume, st.unit),
      s.e1rm != null && t('Est. 1RM') + ' ' + fmtNum(s.e1rm) + ' ' + st.unit
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <>
      <h3 className={exerciseNameClass(ex)} style={{ marginBottom: 2 }}>
        {exerciseNameFor(ex)}
      </h3>
      <div className="muted small" style={{ marginBottom: 10 }}>
        {t('Exercise history')} · {tn('{0} session', '{0} sessions', h.total)}
      </div>
      {/* Only reps work with a load produces an estimate, so the toggle is absent for the rest. */}
      {places.length > 1 && (
        <div className="chips" style={{ marginBottom: 8 }}>
          <button
            type="button"
            className={'chip nocap' + (!placeOn ? ' on' : '')}
            aria-pressed={!placeOn}
            onClick={() => setPlace('')}
          >
            {t('All gyms')}
          </button>
          {places.map(p => (
            <button
              key={p.key}
              type="button"
              className={'chip nocap' + (placeOn === p.key ? ' on' : '')}
              aria-pressed={placeOn === p.key}
              onClick={() => setPlace(p.key)}
            >
              <Icon name="mapPin" />
              {p.label || t('My gym')}
            </button>
          ))}
        </div>
      )}
      {curveOpts.length > 1 && (
        <Segmented
          className="seg-range"
          value={onRel ? 'bodyweight' : onE1 ? 'e1rm' : 'top'}
          onChange={setCurve}
          options={curveOpts}
        />
      )}
      <div className="chart" style={{ marginTop: 8 }}>
        <LineChart
          points={onRel ? rel : onE1 ? h.e1rmPoints : h.points}
          h={140}
          unit={onRel ? '% BW' : onE1 ? st.unit : unit}
          color="var(--blue)"
          ariaLabel={exerciseNameFor(ex)}
        />
      </div>
      <div className="small row" style={{ margin: '6px 0 4px', gap: 5 }}>
        <Icon name="trophy" style={{ fontSize: 14, color: 'var(--gold-ink)' }} />
        {t('Best:')}{' '}
        <b className="accent">
          {onRel ? fmtNum(relBest) + ' % BW' : fmtNum(onE1 ? e1Best : h.best) + ' ' + (onE1 ? st.unit : unit)}
        </b>
      </div>
      {onRel && (
        <div className="small dim">
          {relTop
            ? t('Heaviest set as a share of body weight, per workout')
            : t('Estimated 1RM as a share of body weight, per workout')}
        </div>
      )}
      {repTable.length > 0 && <RepRecords rows={repTable} unit={st.unit} assisted={isAssisted(exId)} />}
      <h4 className="sec">{h.sessions.length < h.total ? t('Last {0} sessions', h.sessions.length) : t('Sessions')}</h4>
      <div className="list">
        {h.sessions.map(s => {
          const recs = recsOf(s)
          // The session badge summarizes the same records as its set trophies. Keep the
          // metric-based marker for modes without set records and when they are turned off.
          const pr = liveRecordsOn(st) && s.mode === 'reps' ? recs.some(kinds => kinds.length > 0) : s.pr
          return (
            <div key={s.id} className="item" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div className="tt">
                  {fmtDate(s.d, true)}{' '}
                  {pr && (
                    <span className="pr">
                      <Icon name="trophy" />
                      PR
                    </span>
                  )}
                </div>
                <div className="ss">
                  {s.sets.map((x, j) => (
                    <Fragment key={j}>
                      {j > 0 && '  ·  '}
                      {setLabel(exId, x, s.target, speedUnitOf(st))}
                      {(recs[j]?.length ?? 0) > 0 && <RecordBadge kinds={recs[j]} assisted={isAssisted(exId)} />}
                    </Fragment>
                  ))}
                </div>
                {tail(s) && (
                  <div className="small dim" style={{ marginTop: 3 }}>
                    {tail(s)}
                  </div>
                )}
              </div>
              {s.value != null && s.value > 0 && (
                <b className="accent nocap" style={{ whiteSpace: 'nowrap' }}>
                  {fmtNum(s.value)} {unit}
                </b>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
// The rep-record table of the history sheet. Rows with nothing logged and nothing estimated stay
// out; "possible" is shown only where it is more than what you have done.
function RepRecords({
  rows,
  unit,
  assisted
}: {
  rows: ReturnType<typeof repRecordTable>
  unit: string | undefined
  assisted: boolean
}) {
  const shown = rows.filter(r => r.best || r.possible)
  if (!shown.length) return null
  return (
    <>
      <h4 className="sec">{t('Rep records')}</h4>
      <table className="reptable">
        <thead>
          <tr>
            <th scope="col">{t('Reps')}</th>
            <th scope="col">{t('Best')}</th>
            <th scope="col">{!assisted && t('Possible')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(r => (
            <tr key={r.r}>
              <th scope="row">{r.r}</th>
              <td>
                {r.best ? (
                  <>
                    <b>
                      {fmtNum(r.best.w)} {unit}
                    </b>{' '}
                    <span className="dim">{fmtDate(r.best.d, true)}</span>
                  </>
                ) : (
                  <span className="dim">–</span>
                )}
              </td>
              <td className="dim">
                {!assisted && r.possible && (!r.best || r.possible > r.best.w)
                  ? `${r.r} × ${fmtNum(r.possible)} ${unit}`
                  : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!assisted && shown.some(r => r.possible) && (
        <div className="small dim" style={{ marginTop: 4 }}>
          {t('Possible: what your best estimated 1RM says you could do for that many reps.')}
        </div>
      )}
    </>
  )
}
export const exerciseHistorySheet = (exId: string) => ui().openSheet(() => <ExerciseHistory exId={exId} />)
