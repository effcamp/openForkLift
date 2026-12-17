import type { Dispatch, SetStateAction } from 'react'
import { useStore } from '../store/useStore.ts'
import { exView } from '@forklift/core/ex-unit'
import { isAssisted } from '@forklift/core/exercises'
import { fmtNum } from '@forklift/core/format'
import { isBw, barFloor, effortOf } from '@forklift/core/history'
import { rpeAs } from '@forklift/core/programmes'
import { dropGrid } from '@forklift/core/plates'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import { SelectRow } from '../components/ui.tsx'
import { nextStep } from '../lib/weight-step.ts'
import {
  policyFor,
  defaultIncrement,
  POLICIES_FOR,
  POLICY_NAME,
  POLICY_DESC,
  MAX_TRIPLE_SETS,
  DENSITY_FLOOR,
  dupReps
} from '@forklift/core/progression'
import { normalizeRepRange } from '@forklift/core/rep-range'
import { backoffWeights } from '@forklift/core/backoff'
import {
  BACKOFF_DEFAULT,
  MAX_BACKOFF_SETS,
  backoffSetsOf,
  backoffSetWeight,
  rpeTargetOf
} from '@forklift/core/effort-target'
import type { BackoffSets, ExCfg, Exercise, Routine } from '@forklift/core/model'
import { PLAN_MAX_SETS } from './ExConfigSheet.tsx'

/* ============================ exercise config ============================ */
// Progression settings for one exercise (issue #17). Shown inside the config sheet because
// "how does this lift go up" belongs next to sets and reps, not in a separate screen. Left
// on "follow the routine" it inherits, so most people never touch it.
export type SetCfg = Dispatch<SetStateAction<ExCfg>>
export const progressionStepOf = (c: ExCfg, mode: string, ex: Exercise, unit: string | undefined): number =>
  c.inc! >= 0 ? c.inc! : mode === 'time' ? 5 : defaultIncrement(ex.id, unit)
// Back-off sets step down by the same Step, so a plan using them needs one even with no rule.
// Bodyweight reps with nothing added (#583) have no load to step: they climb in reps, then sets
// (core/progression.ts climbsReps), so no step is asked for there.
export const progressionStepIsValid = (step: number, policy: string, backoff = false, weightless = false) =>
  weightless || (policy === 'off' && !backoff) || (Number.isFinite(step) && step > 0)
export const weightlessOf = (c: ExCfg, mode: string, bw: boolean) => mode === 'reps' && bw && !(Number(c.weight) > 0)
// Back-off sets (core/backoff.ts) are offered where there is a load to step down: rep work on a
// loaded exercise, not a pyramid (it owns each set), not a rest-pause (one work set), not an
// assistance machine (less load is harder there).
export const backoffOffered = (c: ExCfg, mode: string, ex: Exercise, bw: boolean) =>
  mode === 'reps' &&
  !bw &&
  !isAssisted({ ...c, id: ex.id }) &&
  !(Array.isArray(c.pyramid) && c.pyramid.length) &&
  c.intensifier?.type !== 'restpause'

// A target effort (core/effort-target.ts): the same work, and a load the target can move.
const RPE_TARGETS = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10]
export const aimOffered = (c: ExCfg, mode: string, ex: Exercise, weightless: boolean) =>
  !weightless && backoffOffered(c, mode, ex, false)

// Double and triple progression both climb a rep range (`repsMin`.`reps`), so the sheet keeps it
// normalised for either.
export const climbsRange = (policy: string) => policy === 'double' || policy === 'steady' || policy === 'triple'
// Triple progression's set ceiling while it is being edited: never below the starting sets.
export const setsMaxOf = (c: ExCfg) =>
  Math.max(Math.max(1, Math.round(c.sets!) || 1), Math.min(MAX_TRIPLE_SETS, Math.round(c.setsMax!) || 0))

export function ProgressionFields({
  ex,
  mode,
  c,
  setC,
  routine,
  unit,
  perSide,
  bw,
  fallback,
  freestyle
}: {
  ex: Exercise
  mode: string
  c: ExCfg
  setC: SetCfg
  routine?: Routine | null
  unit?: string
  perSide: boolean
  bw: boolean
  fallback?: string
  freestyle: 'add' | 'edit' | false
}) {
  const profile = useStore(s => s.S)
  const view = exView(profile, ex.id)
  // Triple progression adds sets and then load. Bodyweight work with nothing added already climbs
  // reps and then sets on its own (the rep ceiling below), and has no load to finish the cycle
  // with, so it is not offered there.
  // Undulating days and shorter rests move a load too, so the same holds for them.
  const LOADED_ONLY = ['triple', 'undulating', 'density']
  const options = (POLICIES_FOR[mode] || ['off']).filter(
    p => !LOADED_ONLY.includes(p) || !bw || c.weight! > 0 || c.prog === p
  )
  if (options.length < 2) return null
  const inherited = policyFor({ id: ex.id }, routine, mode, fallback)
  // Freestyle has no routine to follow (#910). An exercise added there opens at what you did last
  // time (#50, core/session-start.ts buildSessionEntry) whatever rule it says, so the add and swap
  // sheets (`freestyle: 'add'`) offer no rule. A freestyle exercise's own settings mid-workout
  // (`'edit'`) rebuild its rows: with no rule at the numbers saved, with one picked by that rule
  // (Workout.jsx openProgressionSettings). It said "Follow the routine (Linear progression)".
  const active =
    freestyle === 'add' || (freestyle && !c.prog) ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, fallback)
  const inc = progressionStepOf(c, mode, ex, unit)
  const canBackoff = backoffOffered(c, mode, ex, bw)
  const backoff = canBackoff && c.backoff === true
  const weightless = weightlessOf(c, mode, bw)
  const effort = effortOf(profile)
  const after = canBackoff ? backoffSetsOf({ ...c, id: ex.id, bodyweight: false }) : null
  const backoffKind = after ? 'sets' : backoff ? 'step' : 'off'
  const typed = c.backoffSets ?? BACKOFF_DEFAULT
  const afterWeight = after
    ? backoffSetWeight(c.weight, after.pct, dropGrid(view, { ...c, id: ex.id }), barFloor(view, ex.id))
    : 0
  // Three sets become one top set and two lighter ones, and back: the work stays what it was.
  const setBackoffKind = (v: string) =>
    setC(x => {
      const { backoffSets: had, backoff: _step, ...rest } = x
      const sets = Math.max(1, Math.round(x.sets ?? 1) || 1)
      if (v === 'sets') {
        if (had) return x
        const lighter = Math.min(MAX_BACKOFF_SETS, sets > 1 ? sets - 1 : BACKOFF_DEFAULT.sets)
        const reps = Math.max(BACKOFF_DEFAULT.reps, Math.round(x.reps ?? 0))
        return { ...rest, sets: 1, backoffSets: { ...BACKOFF_DEFAULT, sets: lighter, reps } }
      }
      const all = had ? Math.min(PLAN_MAX_SETS, sets + (had.sets || 0)) : sets
      return { ...rest, sets: all, ...(v === 'step' ? { backoff: true } : {}) }
    })
  const setAfter = (patch: Partial<BackoffSets>) =>
    setC(x => ({ ...x, backoffSets: { ...BACKOFF_DEFAULT, ...x.backoffSets, ...patch } }))
  const canAim = aimOffered(c, mode, ex, weightless) && freestyle !== 'add'
  const aim = canAim ? rpeTargetOf({ ...c, id: ex.id }) : null
  const invalid = !progressionStepIsValid(inc, active, backoff, weightless)
  // "26 → 24 → 22 kg": what the sets will open at, from the weight and step typed above.
  const preview =
    backoff && c.weight! > 0 && inc > 0
      ? backoffWeights(c.weight!, Math.max(1, Math.round(c.sets!) || 1), inc)
          .map(fmtNum)
          .join(' → ') +
        ' ' +
        unit
      : ''
  const stride = mode === 'reps' && perSide ? 2 : 1
  const range = climbsRange(active) ? normalizeRepRange(c.reps, c.repsMin, stride) : null
  const epleyEligible = mode === 'reps' && !isBw({ ...c, id: ex.id }) && (active === 'linear' || climbsRange(active))
  // What is typed is shown as typed, 0 for an emptied field included: shown as the default 90
  // instead, the field could not be emptied to type a new percentage.
  const deloadPercent = Math.round(
    (c.deloadFactor != null && Number.isFinite(Number(c.deloadFactor)) ? Number(c.deloadFactor) : 0.9) * 100
  )
  const setRule = (v: string) =>
    setC(x => {
      const next: ExCfg = { ...x, prog: v || undefined }
      // Greyskull's final set is taken to failure by design, so choosing it here switches "Last set
      // to failure" on too, unless it was already decided. Only the sheet's draft: nothing is
      // written until Save, and a plan saved before stays what it was.
      if (v === 'greyskull' && next.lastToFailure == null) next.lastToFailure = true
      const picked = policyFor({ ...next, id: ex.id }, routine, mode, fallback)
      // Triple progression opens with room for two more sets, the usual 3 to 5.
      if (picked === 'triple' && !(next.setsMax! > 0))
        next.setsMax = Math.min(MAX_TRIPLE_SETS, Math.max(1, Math.round(next.sets!) || 1) + 2)
      return climbsRange(picked) ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, stride) } : next
    })
  return (
    <>
      <h4 className="sec">{t('Progression')}</h4>
      {freestyle === 'add' ? (
        <div className="small dim" style={{ marginBottom: 18 }}>
          {t(
            'Freestyle repeats what you did last time, with no progression rule. Rules apply to exercises in a routine.'
          )}
        </div>
      ) : (
        <>
          <div className="sect-b" style={{ marginBottom: 8 }}>
            <SelectRow
              title={t('Rule')}
              sheetTitle={t('Progression')}
              value={c.prog || ''}
              onChange={setRule}
              options={[
                {
                  value: '',
                  label: freestyle ? t('No rule (freestyle)') : t('Follow the routine ({0})', t(POLICY_NAME[inherited]))
                },
                ...options.map(p => ({ value: p, label: t(POLICY_NAME[p]) }))
              ]}
            />
          </div>
          <div className="small dim" style={{ marginBottom: active === 'off' ? 18 : 10 }}>
            {freestyle && !c.prog
              ? t('Freestyle keeps the numbers you set. A rule picked here applies to this workout only.')
              : t(POLICY_DESC[active])}
          </div>
        </>
      )}
      {/* Double progression on a weighted exercise fills this row with four steppers; `cfgrow-4`
        lets it wrap into two pairs on phones, where four abreast left the inputs a few px wide. */}
      {weightless && active !== 'off' && (
        <div className="small dim" style={{ marginBottom: 12 }}>
          {t('Nothing to add in weight here: it goes up in reps, then sets.')}
        </div>
      )}
      {(active !== 'off' || backoff) && (!weightless || climbsRange(active) || active === 'triple') && (
        <div
          className={'row cfgrow' + ((active === 'double' && epleyEligible) || active === 'triple' ? ' cfgrow-4' : '')}
          style={{ marginBottom: 18 }}
        >
          {!weightless && (
            <Stepper
              label={mode === 'time' ? t('Step (seconds)') : t('Step ({0})', unit)}
              value={inc}
              step={mode === 'time' ? 5 : 1.25}
              decimal={mode !== 'time'}
              invalid={invalid}
              className={invalid ? 'invalid' : ''}
              onStep={mode === 'time' ? undefined : (v, _s, dir) => nextStep(v, dir, unit)}
              onChange={v => setC(x => ({ ...x, inc: v }))}
            />
          )}
          {climbsRange(active) && (
            <>
              {/* The draft stays as typed: normalising on every keystroke turned "12" into 92 (the
            "1" was pulled above the lower bound first). Save and the engine normalise anyway. */}
              <Stepper
                label={t('Reps from')}
                value={c.repsMin ?? range!.repsMin}
                step={stride}
                decimal={false}
                onChange={v => setC(x => ({ ...x, repsMin: v }))}
              />
              <Stepper
                label={t('Reps up to')}
                value={c.reps ?? range!.reps}
                step={stride}
                decimal={false}
                onChange={v => setC(x => ({ ...x, reps: v }))}
              />
            </>
          )}
          {/* Where triple progression stops adding sets; the Sets above are where it starts. */}
          {active === 'triple' && (
            <Stepper
              label={t('Sets up to')}
              value={c.setsMax ?? setsMaxOf(c)}
              step={1}
              decimal={false}
              onChange={v => setC(x => ({ ...x, setsMax: v }))}
            />
          )}
          {epleyEligible && (
            <Stepper
              label={t('Deload 1RM (%)')}
              value={deloadPercent}
              step={5}
              min={50}
              max={95}
              decimal={false}
              onChange={v => setC(x => ({ ...x, deloadFactor: Number(v) / 100 }))}
            />
          )}
          {/* Shorter rests stop at this floor; the start is the exercise's own rest (or the default). */}
          {active === 'density' && (
            <Stepper
              label={t('Rest down to (s)')}
              value={c.restMin ?? DENSITY_FLOOR}
              step={15}
              min={15}
              max={600}
              decimal={false}
              onChange={v => setC(x => ({ ...x, restMin: v }))}
            />
          )}
        </div>
      )}
      {/* What the three undulating days ask for, from the reps above. */}
      {active === 'undulating' && mode === 'reps' && (
        <div className="small dim" style={{ marginTop: -8, marginBottom: 18 }}>
          {t(
            'Medium {0} reps · heavy {1} · light {2}',
            dupReps({ ...c, id: ex.id }, 'medium'),
            dupReps({ ...c, id: ex.id }, 'heavy'),
            dupReps({ ...c, id: ex.id }, 'light')
          )}
        </div>
      )}
      {invalid && (
        <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: -10, marginBottom: 18 }}>
          {t('Enter a positive step to use this progression rule.')}
        </div>
      )}
      {/* Off by default and only written when on, so every plan saved before it stays the shape
        it was. Either each set a step (the one above) lighter than the last (core/backoff.ts), or
        sets of their own after the top ones (core/effort-target.ts). */}
      {canBackoff && (
        <>
          <div className="sect-b" style={{ marginBottom: 8 }}>
            <SelectRow
              title={t('Back-off sets')}
              value={backoffKind}
              onChange={setBackoffKind}
              options={[
                { value: 'off', label: t('Off'), subtitle: t('All sets at the same weight.') },
                {
                  value: 'sets',
                  label: t('After the top set'),
                  subtitle: t('A few lighter sets once the heavy work is done, at their own reps.')
                },
                {
                  value: 'step',
                  label: t('One step each set'),
                  subtitle: t('Each set one step lighter than the one before.')
                }
              ]}
            />
          </div>
          {after && (
            <div className="row cfgrow" style={{ marginBottom: 8 }}>
              <Stepper
                label={t('Back-off sets')}
                value={typed.sets}
                step={1}
                min={1}
                max={MAX_BACKOFF_SETS}
                decimal={false}
                onChange={v => setAfter({ sets: v })}
              />
              <Stepper
                label={t('Lighter by (%)')}
                value={typed.pct}
                step={5}
                min={5}
                max={50}
                decimal={false}
                onChange={v => setAfter({ pct: v })}
              />
              <Stepper
                label={t('Back-off reps')}
                value={typed.reps}
                step={stride}
                min={stride}
                decimal={false}
                onChange={v => setAfter({ reps: v })}
              />
            </div>
          )}
          <div className="small dim" style={{ marginBottom: 18 }}>
            {after
              ? afterWeight
                ? t(
                    'That is {0} × {1} at {2} {3}. Only the top sets decide when the weight goes up.',
                    after.sets,
                    after.reps,
                    fmtNum(afterWeight),
                    unit
                  )
                : t('Only the top sets decide when the weight goes up.')
              : backoff
                ? preview
                  ? t(
                      'Sets open at {0}. The first set goes up when every set reaches its reps, and the rest follow it.',
                      preview
                    )
                  : t('The first set goes up when every set reaches its reps, and the rest follow it.')
                : t('All sets at the same weight.')}
          </div>
        </>
      )}
      {canAim && (
        <>
          <div className="sect-b" style={{ marginBottom: 8 }}>
            <SelectRow
              title={t('Target effort')}
              value={aim ?? 0}
              onChange={v => setC(x => ({ ...x, rpeTarget: v || undefined }))}
              options={[
                { value: 0, label: t('No target') },
                ...RPE_TARGETS.map(v => {
                  const r = rpeAs(v, effort)
                  return {
                    value: v,
                    label: `${r.k} ${fmtNum(r.v)}`,
                    subtitle: v === 10 ? t('Nothing left') : t('About {0} reps left', fmtNum(10 - v))
                  }
                })
              ]}
            />
          </div>
          <div className="small dim" style={{ marginBottom: 18 }}>
            {aim == null
              ? t('Pick how hard a set should feel, and the weights follow what you rate.')
              : effort === 'none'
                ? t('Effort per set is off. Turn it on in Settings → Workout so you can rate your sets.')
                : t(
                    'If a set feels harder, the sets left today get lighter and the weight stays the same next time. If it feels much easier, the weight can go up sooner.'
                  )}
          </div>
        </>
      )}
    </>
  )
}
