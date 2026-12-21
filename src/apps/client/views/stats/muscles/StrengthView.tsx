import { useMemo } from 'react'
import { EXIDX } from '@forklift/core/exercises'
import { workoutAt } from '@forklift/core/history'
import { fmtNum, fmtDate } from '@forklift/core/format'
import { t, exerciseNameClass } from '@forklift/core/i18n'
import { exerciseHistorySheet } from '../../../sheets.tsx'
import { BarRow } from '../../../components/StatBars.tsx'
import BodyMap from '../../../components/BodyMap.tsx'
import { rankOf, MUSCLE_NAME, musclesOf, loadOfWorkouts } from '@forklift/core/muscles'
import { strengthOf, STRENGTH_FLOOR } from '../../../lib/recovery.ts'
import { strengthExerciseRowsForMuscle } from '../../../lib/strength-exercises.ts'
import { isWarmupRow } from '@forklift/core/workout-model'
import type { State, Workout } from '@forklift/core/model'
import { type PerMuscle, profileBodyweightKg, round1 } from '../common.ts'
import type { MusclePick } from './muscle-pick.ts'
import { DAY_MS } from '@forklift/core/time'

const STRENGTH_LEVELS = [
  { at: STRENGTH_FLOOR, level: 0 },
  { at: 0.625, level: 1 },
  { at: 0.75, level: 2 },
  { at: 0.875, level: 3 },
  { at: 1, level: 4 }
]

// When each muscle was last trained, in ms.
function latestMuscleTraining(workouts: Workout[]) {
  const latest: PerMuscle = {}
  for (const workout of workouts || []) {
    const timestamp = workoutAt(workout)
    if (!Number.isFinite(timestamp)) continue
    for (const entry of workout.entries || []) {
      if (!(entry.sets || []).some(set => set?.done === true && !isWarmupRow(set))) continue
      const exercise = EXIDX[entry.id] || entry.exercise || entry
      for (const slug of Object.keys(musclesOf(exercise))) {
        const was = latest[slug]
        if (was == null || timestamp > was) latest[slug] = timestamp
      }
    }
  }
  return latest
}

/**
 * Return the whole weeks since a completed muscle-training timestamp.
 *
 * @param {number} now Current render-time timestamp in milliseconds.
 * @param {number} lastTrained Timestamp of the latest completed training event.
 * @returns {number} Non-negative whole weeks, including zero for ages under seven days.
 */
function weeksSinceTraining(now: number, lastTrained: number) {
  return Math.max(0, Math.floor((now - lastTrained) / DAY_MS / 7))
}

function StrengthLegend() {
  return (
    <div className="hm-legend hm-strength" aria-label={t('Strength')}>
      <span>
        1 <span className="dim">{t('full')}</span>
      </span>
      <div className="hm-c l4" />
      <div className="hm-c l3" />
      <div className="hm-c l2" />
      <div className="hm-c l1" />
      <div className="hm-c l0" />
      <span>
        {fmtNum(STRENGTH_FLOOR)} <span className="dim">{t('floor')}</span>
      </span>
    </div>
  )
}

/** The picked muscle's exercises. A row quotes the exercise's estimated 1RM, so a tap opens the
    exercise history sheet: the curve behind that number plus the last sessions set by set. */
function MuscleExercises({ S, now, sel }: { S: State; now: number; sel: string }) {
  const muscleExercises = useMemo(() => strengthExerciseRowsForMuscle(S, now, sel), [S, now, sel])
  return (
    <>
      <h4 className="sec" style={{ marginTop: 14 }}>
        {t('Exercises')} · {t(MUSCLE_NAME[sel])}
      </h4>
      {muscleExercises.length ? (
        <div className="sbar-list">
          {muscleExercises.map(row => (
            <BarRow
              key={row.id}
              className="sbar-2l"
              fill={Math.round(row.decay * 100) / 100}
              label={
                <>
                  <span className="sbar-l1">
                    <span className={EXIDX[row.id] ? exerciseNameClass(EXIDX[row.id]) : undefined}>{row.name}</span>
                    <span className="sbar-tag">{row.primary === sel ? t('primary') : t('secondary')}</span>
                  </span>
                  <span className="sbar-l2">
                    {t('Est. 1RM')}: {fmtNum(row.est)} {S.unit} · {fmtDate(row.estDate, true)}
                  </span>
                </>
              }
              value={
                <>
                  <b>
                    {fmtNum(row.current)} {S.unit}
                  </b>
                  <span className="sbar-of"> · {Math.round(row.decay * 100)}%</span>
                </>
              }
              onClick={() => exerciseHistorySheet(row.id)}
            />
          ))}
        </div>
      ) : (
        <div className="muted small">{t('No exercises with an estimated 1RM yet.')}</div>
      )}
    </>
  )
}

/** Detrained muscles: the bar is retained strength, the value says how long ago the muscle was last
    trained, with its sets in the last 90 days when there are any. */
function DetrainedMuscles({ strength, workouts, now }: { strength: PerMuscle; workouts: Workout[]; now: number }) {
  const lastTrained = useMemo(() => latestMuscleTraining(workouts), [workouts])
  const strengthHint = (slug: string) => {
    const last = lastTrained[slug]
    if (last == null) return t('not trained')
    const weeks = weeksSinceTraining(now, last)
    return t('Weeks since training: {0}', weeks)
  }
  const { worked } = rankOf(strength)
  const detrained = worked.filter((slug: string) => (strength[slug] ?? 0) < 1)
  if (!detrained.length) return null
  const vol90 = loadOfWorkouts(
    workouts.filter(w => workoutAt(w) > now - 90 * DAY_MS),
    null
  )
  return (
    <div className="sbar-list" style={{ marginTop: 8 }}>
      {detrained.map(slug => {
        const sets90 = round1(vol90[slug])
        return (
          <BarRow
            key={slug}
            className={sets90 ? 'sbar-2l' : ''}
            fill={strength[slug]}
            label={t(MUSCLE_NAME[slug])}
            value={
              <>
                {sets90 ? <b>{t('{0} sets', fmtNum(sets90))}</b> : strengthHint(slug)}
                {sets90 ? <span className="sbar-l2">{strengthHint(slug)}</span> : null}
              </>
            }
          />
        )
      })}
    </div>
  )
}

export function StrengthView({ S, now, sel, toggleSel }: MusclePick & { S: State; now: number }) {
  const workouts = S.workouts
  const bodyweightKg = useMemo(() => profileBodyweightKg(S), [S.bodyweight, S.unit])
  const strength = useMemo(
    (): PerMuscle => strengthOf(workouts, now, { bodyweightKg, unit: S.unit }),
    [workouts, now, bodyweightKg, S.unit]
  )
  return (
    <>
      <BodyMap
        className="tappable hm-strength"
        load={strength}
        thresholds={STRENGTH_LEVELS}
        body={S.body}
        selected={sel}
        onMuscle={toggleSel}
      />
      <StrengthLegend />
      <div className="muted small" style={{ marginTop: 10 }}>
        {t('Strength shows retained muscle strength. Train again to reset it.')}
      </div>
      {sel ? (
        <MuscleExercises S={S} now={now} sel={sel} />
      ) : (
        <div className="muted small" style={{ marginTop: 10 }}>
          {t('Tap a muscle to see its exercises.')}
        </div>
      )}
      <DetrainedMuscles strength={strength} workouts={workouts} now={now} />
    </>
  )
}
