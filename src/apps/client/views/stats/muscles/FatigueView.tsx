import { useMemo } from 'react'
import { t } from '@forklift/core/i18n'
import BodyMap from '../../../components/BodyMap.tsx'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import { fatigueOf } from '../../../lib/recovery.ts'
import {
  fatigueStateOf,
  fatigueRecoveryMs,
  fmtRecoveryIn,
  recoveryEtas,
  fmtRecoveryShort,
  fmtReadyAt
} from '../../../lib/recovery-view.ts'
import { withCheckIn, type Nudge } from '../../../lib/recovery-check-in.ts'
import { activityStimuli } from '../../../lib/activities.ts'
import type { State } from '@forklift/core/model'
import { profileBodyweightKg, type PerMuscle } from '../common.ts'
import type { MusclePick } from './muscle-pick.ts'

const FATIGUE_LEVELS = [
  { at: 0, level: 0 },
  { at: 0.15, level: 1 },
  { at: 0.25, level: 2 },
  { at: 0.4, level: 3 },
  { at: 0.55, level: 4, exclusive: true }
]

function FatigueLegend() {
  return (
    <div className="hm-legend hm-fatigue" aria-label={t('Fatigue')}>
      <span>{t('Fatigued')}</span>
      <div className="hm-c l4" />
      <span>{t('Recovering')}</span>
      <div className="hm-c l2" />
      <span>{t('Ready')}</span>
      <div className="hm-c l0" />
    </div>
  )
}

/* The three map bands as one zone bar: a marker at the selected muscle's value with the
   percentage above it, the 0–100% endpoints below, and each band's name under its own
   zone. Zones are the legend's own ramp (grey ready, yellow recovering, red fatigued) and
   their boundaries match fatigueStateOf, so the bar and the map shade never disagree. */
function FatigueBar({ value }: { value: number }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100)
  const at = `clamp(0px, calc(${pct}% - 1.5px), calc(100% - 3px))`
  const atValue = `clamp(16px, ${pct}%, calc(100% - 16px))`
  return (
    <>
      <div className="fbarwrap">
        <div className="fbar" role="img" aria-label={`${t('Fatigue')}: ${pct}% · ${fatigueLabel(value)}`}>
          <span className="zone ready" />
          <span className="zone recovering" />
          <span className="zone fatigued" />
        </div>
        <span className="knob" style={{ insetInlineStart: at }} />
        <span className="fval" style={{ insetInlineStart: atValue }}>
          {pct}%
        </span>
      </div>
      <div className="fends">
        <span>0%</span>
        <span>100%</span>
      </div>
      <div className="fzones">
        <span className="z ready">{t('Ready')}</span>
        <span className="z recovering">{t('Recovering')}</span>
        <span className="z fatigued">{t('Fatigued')}</span>
      </div>
    </>
  )
}

function fatigueLabel(value: number) {
  const state = fatigueStateOf(value)
  return t(state === 'ready' ? 'Ready' : state === 'recovering' ? 'Recovering' : 'Fatigued')
}

type Etas = ReturnType<typeof recoveryEtas>

/** Recovery in hours (gm-live 1.4.5): when each tired muscle is ready again, from the same half-life
    model, assuming you rest it. Soonest first; a tap shows it on the map. */
function ReadyAgain({ etas, now, sel, toggleSel }: MusclePick & { etas: Etas; now: number }) {
  return (
    <div className="rec-etas" data-recovery-etas>
      <div className="rec-etas-h">{t('Ready again')}</div>
      {etas.map(e => (
        <button
          type="button"
          key={e.slug}
          className={'rec-eta' + (sel === e.slug ? ' on' : '')}
          data-eta={e.slug}
          aria-pressed={sel === e.slug}
          aria-label={t(
            '{0} ready in {1} ({2})',
            t(MUSCLE_NAME[e.slug]),
            fmtRecoveryShort(e.ms),
            fmtReadyAt(e.at, now)
          )}
          onClick={() => toggleSel(e.slug)}
        >
          <span className={'rec-dot ' + e.state} aria-hidden="true" />
          <span className="rec-n">{t(MUSCLE_NAME[e.slug])}</span>
          <span className="rec-t">{fmtRecoveryShort(e.ms)}</span>
          <span className="rec-at">{fmtReadyAt(e.at, now)}</span>
        </button>
      ))}
    </div>
  )
}

/** The picked muscle: how tired it is and when it has recovered. */
function FatigueDetail({ sel, value, nudge, now }: { sel: string; value: number; nudge?: Nudge; now: number }) {
  const recovery = fatigueRecoveryMs(value, sel, nudge)
  return (
    <div className="fdetail" style={{ borderTop: 'var(--hair) solid var(--sep)', marginTop: 4, paddingTop: 10 }}>
      <div className="fname">
        <b>{t(MUSCLE_NAME[sel])}</b>
      </div>
      <FatigueBar value={value} />
      {recovery.toRecoveringMs != null && (
        <div className="small dim" style={{ marginTop: 6 }}>
          {t('Recovering {0}', fmtRecoveryIn(recovery.toRecoveringMs))}
        </div>
      )}
      {recovery.toReadyMs != null && (
        <div className="small dim">
          {t('Ready {0}', fmtRecoveryIn(recovery.toReadyMs))} ({fmtReadyAt(now + recovery.toReadyMs, now)})
        </div>
      )}
      {nudge && <div className="small dim">{t('With your check-in counted')}</div>}
    </div>
  )
}

export function FatigueView({ S, now, sel, toggleSel }: MusclePick & { S: State; now: number }) {
  const workouts = S.workouts
  const bodyweightKg = useMemo(() => profileBodyweightKg(S), [S.bodyweight, S.unit])
  // Runs and matches (lib/activities.ts) load the muscles they use, next to the workouts.
  const trained = useMemo(
    (): PerMuscle => fatigueOf(workouts, now, { bodyweightKg, unit: S.unit, activities: activityStimuli(S, now) }),
    [workouts, now, bodyweightKg, S.unit, S.activities, S.activityRecovery]
  )
  // The check-in moves it a little for a day, and the text says so.
  const { dayForm, activities, activityRecovery } = S
  const { fatigue, nudges } = useMemo(
    () => withCheckIn(trained, { dayForm, workouts, activities, activityRecovery }, now),
    [trained, now, dayForm, workouts, activities, activityRecovery]
  )
  const etas = useMemo(() => recoveryEtas(fatigue, now, nudges), [fatigue, nudges, now])
  return (
    <>
      <BodyMap
        className="tappable hm-fatigue"
        load={fatigue}
        thresholds={FATIGUE_LEVELS}
        body={S.body}
        selected={sel}
        onMuscle={toggleSel}
      />
      <FatigueLegend />
      <div className="muted small" style={{ marginTop: 10 }}>
        {t('Fatigue shows how recently each muscle was trained. High means rest.')}{' '}
        {Object.keys(nudges).length > 0 && t('Your check-in is counted.')}
      </div>
      {etas.length > 0 && <ReadyAgain {...{ etas, now, sel, toggleSel }} />}
      {sel && <FatigueDetail sel={sel} value={fatigue[sel] || 0} nudge={nudges[sel]} now={now} />}
    </>
  )
}
