// Lifting next to food (FEATURES.md §11, nutrition's TrainingChip and ProteinMeals on its Today):
// on the diary day, the session done (and roughly what it cost) or the one planned, with the usual
// start and a carbs hint today; and the protein meals, a dot for each meal with enough protein.
// The gym's workouts, plan and body weight come from the profile on this device
// (lib/food-training.ts has the rules).
import { useState, type CSSProperties } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtClock, fmtNum, todayISO } from '@forklift/core/format'
import { comingDay, daysOfLoop } from '@forklift/core/coming-days'
import { effectiveRoutines } from '@forklift/core/history'
import { latestWeightKg } from '../lib/food-body.ts'
import { proteinMealsOf, trainingDay } from '../lib/food-training.ts'
import Icon from './Icon.tsx'
import type { DayTargets, DiaryDay } from '@forklift/contract/food/types'
import type { State } from '@forklift/core/model'
import { energyText } from '../lib/food-labels.ts'
import { noonOf } from '@forklift/core/time'

/** A clock time for minutes after midnight. */
const clockAt = (m: number) => fmtClock(noonOf('2000-01-01') + (m - 720) * 60e3)

const plannedText = (name: string, usual: number | null, open: boolean): string => {
  if (usual == null) return open ? t('Next: {0}', name) : t('Planned: {0}', name)
  return open
    ? t('Next: {0}, usually around {1}', name, clockAt(usual))
    : t('{0} today, usually around {1}', name, clockAt(usual))
}

/** A day from today on of your own loop that nothing is set for: its next routine may be trained then, but is not planned. */
export const isOpenDay = (S: State, date: string): boolean =>
  date >= todayISO() && daysOfLoop(S) && comingDay(S, date).kind === 'open'

/** What the gym says about `date`: chips for the sessions done, the one planned, or a rest day. */
export function TrainingChips({ date }: { date: string }) {
  const S = useStore(s => s.S)
  const planned = (effectiveRoutines(S, date) as { name: string }[]).map(r => r.name)
  const d = trainingDay({
    workouts: S.workouts ?? [],
    date,
    today: todayISO(),
    planned,
    hasPlan: (S.routines ?? []).length > 0,
    weightKg: latestWeightKg(S)
  })
  const open = isOpenDay(S, date)
  // An open today is no rest day yet.
  const rest = d.rest && !(open && date === todayISO())
  if (!d.done.length && !d.planned.length && !rest) return null
  return (
    <div className="food-train" role="group" aria-label={t('Training')}>
      {d.done.map((w, i) => {
        const parts = [
          w.name ?? t('Workout'),
          w.minutes ? t('{0} min', fmtNum(w.minutes)) : '',
          w.kcal ? t('about {0}', energyText(w.kcal)) : '',
          w.prs ? t('{0} PR', fmtNum(w.prs)) : ''
        ].filter(Boolean)
        // a tap explains the number (a tooltip never reaches a phone)
        return (
          <button
            key={w.id ?? i}
            type="button"
            className="food-train-chip done"
            disabled={!w.kcal}
            onClick={() =>
              useUI
                .getState()
                .toast(
                  t(
                    'Rough cost of the session. It is already part of what you burn, so it is not added to your target.'
                  )
                )
            }
          >
            <Icon name="dumbbell" />
            {parts.join(' · ')}
          </button>
        )
      })}
      {d.planned.length > 0 && (
        <span className="food-train-chip">
          <Icon name="dumbbell" />
          {plannedText(d.planned.join(' + '), d.usual, open)}
        </span>
      )}
      {rest && (
        <span className="food-train-chip rest">
          <Icon name="moon" />
          {t('Rest day')}
        </span>
      )}
      {d.fuel && (
        <span className="food-train-chip">
          <Icon name="clock" />
          {t('Carbs 1 to 2 hours before help the session')}
        </span>
      )}
    </div>
  )
}

/** Whether `date` has a logged workout. */
const liftedOn = (S: State, date: string) => (S.workouts ?? []).some(w => w.d === date)

/**
 * Protein meals: how many meals brought at least 0.4 g per kg (at least 20 g), out of the meals
 * that count as one (Settings, Food), at most four. Spreading protein beats one big dinner for people who train (Schoenfeld &
 * Aragon 2018). A nudge, not a rule: a tap on its
 * name says why. `compact` is the line on Home.
 */
export function ProteinMeals({
  day,
  targets,
  compact = false
}: {
  day: DiaryDay
  targets: DayTargets | null
  compact?: boolean
}) {
  const S = useStore(s => s.S)
  const [why, setWhy] = useState(false)
  const f = proteinMealsOf(day.meals, latestWeightKg(S), targets?.protein)
  if (!f) return null
  const count = t('{0} of {1}', fmtNum(f.count), fmtNum(f.goal))
  return (
    <div
      className={'food-pmeals' + (compact ? ' compact' : '')}
      role="group"
      aria-label={`${t('Protein meals')}: ${count}`}
    >
      <div className="food-pmeals-h">
        {compact ? (
          <span>{t('Protein meals')}</span>
        ) : (
          <span>
            <button type="button" className="food-meal-n" aria-expanded={why} onClick={() => setWhy(!why)}>
              {t('Protein meals')}
              <Icon name="info" />
            </button>
          </span>
        )}
        <span className="food-pmeals-dots" aria-hidden="true">
          {Array.from({ length: f.goal }, (_, i) => (
            <i key={i} className={i < f.count ? 'on' : undefined} />
          ))}
        </span>
        <span className="muted">{count}</span>
      </div>
      {why && (
        <p className="muted small">
          {t('A meal counts from {0} g. Spread over the day, protein builds more than one big dinner.', fmtNum(f.per))}
          {liftedOn(S, day.date) && f.count < f.goal ? ' ' + t('Lift day: make one of them soon after training.') : ''}
        </p>
      )}
    </div>
  )
}

/** A thin bar for a share of a target (0 to 1). */
export const Bar = ({ share, label, max, now }: { share: number; label: string; max: number; now: number }) => (
  <span
    className="pbar"
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={Math.round(max)}
    aria-valuenow={Math.round(Math.min(now, max))}
  >
    <i style={{ '--p': share } as CSSProperties} />
  </span>
)
