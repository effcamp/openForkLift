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
  climbsRange,
  offeredRules,
  ruleOf,
  POLICY_NAME,
  POLICY_DESC,
  MAX_TRIPLE_SETS,
  DENSITY_FLOOR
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
import { PLAN_MAX_SETS } from './ex-config/limits.ts'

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

// Triple progression's set ceiling while it is being edited: never below the starting sets.
export const setsMaxOf = (c: ExCfg) =>
  Math.max(Math.max(1, Math.round(c.sets!) || 1), Math.min(MAX_TRIPLE_SETS, Math.round(c.setsMax!) || 0))

// The rule this exercise runs on. Freestyle has no routine to follow (#910). An exercise added
// there opens at what you did last time (#50, core/session-start.ts buildSessionEntry) whatever
// rule it says, so the add and swap sheets (`freestyle: 'add'`) offer no rule. A freestyle
// exercise's own settings mid-workout (`'edit'`) rebuild its rows: with no rule at the numbers
// saved, with one picked by that rule (Workout.tsx openProgressionSettings). It said "Follow the
// routine (Linear progression)".
function activeRuleOf(p: FieldsProps) {
  const { c, ex, routine, mode, fallback, freestyle } = p
  return freestyle === 'add' || (freestyle && !c.prog) ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, fallback)
}
// Three sets become one top set and two lighter ones, and back: the work stays what it was.
function withBackoffKind(x: ExCfg, v: string): ExCfg {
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
}
// "26 → 24 → 22 kg": what the sets will open at, from the weight and step typed above.
const backoffPreview = (c: ExCfg, backoff: boolean, inc: number, unit: string | undefined) =>
  backoff && c.weight! > 0 && inc > 0
    ? backoffWeights(c.weight!, Math.max(1, Math.round(c.sets!) || 1), inc)
        .map(fmtNum)
        .join(' → ') +
      ' ' +
      unit
    : ''
// What is typed is shown as typed, 0 for an emptied field included: shown as the default 90
// instead, the field could not be emptied to type a new percentage.
const deloadPercentOf = (c: ExCfg) =>
  Math.round((c.deloadFactor != null && Number.isFinite(Number(c.deloadFactor)) ? Number(c.deloadFactor) : 0.9) * 100)

interface FieldsProps {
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
}

function RuleChoice({
  p,
  options,
  active,
  stride
}: {
  p: FieldsProps
  options: string[]
  active: string
  stride: number
}) {
  const { c, setC, ex, routine, mode, fallback, freestyle } = p
  if (freestyle === 'add')
    return (
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t(
          'Freestyle repeats what you did last time, with no progression rule. Rules apply to exercises in a routine.'
        )}
      </div>
    )
  const inherited = policyFor({ id: ex.id }, routine, mode, fallback)
  const setRule = (v: string) =>
    setC(x => {
      // Only the sheet's draft: nothing is written until Save.
      const draft: ExCfg = { ...x, prog: v || undefined }
      const picked = policyFor({ ...draft, id: ex.id }, routine, mode, fallback)
      const next = ruleOf(picked)?.opensWith?.(draft, picked === v) ?? draft
      return climbsRange(picked) ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, stride) } : next
    })
  return (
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
            ...options.map(o => ({ value: o, label: t(POLICY_NAME[o]) }))
          ]}
        />
      </div>
      <div className="small dim" style={{ marginBottom: active === 'off' ? 18 : 10 }}>
        {freestyle && !c.prog
          ? t('Freestyle keeps the numbers you set. A rule picked here applies to this workout only.')
          : t(POLICY_DESC[active])}
      </div>
    </>
  )
}

// How much the load or the time goes up each time.
function StepStepper({ p, inc, invalid }: { p: FieldsProps; inc: number; invalid: boolean }) {
  const { setC, mode, unit } = p
  return (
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
  )
}

interface StepperRowProps {
  p: FieldsProps
  active: string
  inc: number
  invalid: boolean
  weightless: boolean
  stride: number
}
// Double progression on a weighted exercise fills this row with four steppers; `cfgrow-4`
// lets it wrap into two pairs on phones, where four abreast left the inputs a few px wide.
function RuleSteppers({ p, active, inc, invalid, weightless, stride }: StepperRowProps) {
  const { c, setC, ex } = p
  const rule = ruleOf(active)
  const range = climbsRange(active) ? normalizeRepRange(c.reps, c.repsMin, stride) : null
  const epleyEligible = rule?.deloadPercent === true && !isBw({ ...c, id: ex.id })
  return (
    <div
      className={'row cfgrow' + (range && (epleyEligible || rule?.setting) ? ' cfgrow-4' : '')}
      style={{ marginBottom: 18 }}
    >
      {!weightless && <StepStepper p={p} inc={inc} invalid={invalid} />}
      {range && (
        <>
          {/* The draft stays as typed: normalising on every keystroke turned "12" into 92 (the
            "1" was pulled above the lower bound first). Save and the engine normalise anyway. */}
          <Stepper
            label={t('Reps from')}
            value={c.repsMin ?? range.repsMin}
            step={stride}
            decimal={false}
            onChange={v => setC(x => ({ ...x, repsMin: v }))}
          />
          <Stepper
            label={t('Reps up to')}
            value={c.reps ?? range.reps}
            step={stride}
            decimal={false}
            onChange={v => setC(x => ({ ...x, reps: v }))}
          />
        </>
      )}
      {/* Where triple progression stops adding sets; the Sets above are where it starts. */}
      {rule?.setting === 'setsMax' && (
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
          value={deloadPercentOf(c)}
          step={5}
          min={50}
          max={95}
          decimal={false}
          onChange={v => setC(x => ({ ...x, deloadFactor: Number(v) / 100 }))}
        />
      )}
      {/* Shorter rests stop at this floor; the start is the exercise's own rest (or the default). */}
      {rule?.setting === 'restMin' && (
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
  )
}

type After = ReturnType<typeof backoffSetsOf>
function backoffNote(after: After, afterWeight: number, backoff: boolean, preview: string, unit: string | undefined) {
  if (after)
    return afterWeight
      ? t(
          'That is {0} × {1} at {2} {3}. Only the top sets decide when the weight goes up.',
          after.sets,
          after.reps,
          fmtNum(afterWeight),
          unit
        )
      : t('Only the top sets decide when the weight goes up.')
  if (!backoff) return t('All sets at the same weight.')
  return preview
    ? t('Sets open at {0}. The first set goes up when every set reaches its reps, and the rest follow it.', preview)
    : t('The first set goes up when every set reaches its reps, and the rest follow it.')
}

/* Off by default and only written when on, so every plan saved before it stays the shape
  it was. Either each set a step (the one above) lighter than the last (core/backoff.ts), or
  sets of their own after the top ones (core/effort-target.ts). */
function BackoffFields({ p, backoff, inc, stride }: { p: FieldsProps; backoff: boolean; inc: number; stride: number }) {
  const { c, setC, ex, unit } = p
  const view = exView(
    useStore(s => s.S),
    ex.id
  )
  const after = backoffSetsOf({ ...c, id: ex.id, bodyweight: false })
  const backoffKind = after ? 'sets' : backoff ? 'step' : 'off'
  const typed = c.backoffSets ?? BACKOFF_DEFAULT
  const afterWeight = after
    ? backoffSetWeight(c.weight, after.pct, dropGrid(view, { ...c, id: ex.id }), barFloor(view, ex.id))
    : 0
  const setAfter = (patch: Partial<BackoffSets>) =>
    setC(x => ({ ...x, backoffSets: { ...BACKOFF_DEFAULT, ...x.backoffSets, ...patch } }))
  return (
    <>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <SelectRow
          title={t('Back-off sets')}
          value={backoffKind}
          onChange={v => setC(x => withBackoffKind(x, v))}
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
        {backoffNote(after, afterWeight, backoff, backoffPreview(c, backoff, inc, unit), unit)}
      </div>
    </>
  )
}

function aimNote(aim: number | null, effort: string) {
  if (aim == null) return t('Pick how hard a set should feel, and the weights follow what you rate.')
  return effort === 'none'
    ? t('Effort per set is off. Turn it on in Settings → Workout so you can rate your sets.')
    : t(
        'If a set feels harder, the sets left today get lighter and the weight stays the same next time. If it feels much easier, the weight can go up sooner.'
      )
}

function AimFields({ p }: { p: FieldsProps }) {
  const { c, setC, ex } = p
  const effort = useStore(s => effortOf(s.S))
  const aim = rpeTargetOf({ ...c, id: ex.id })
  return (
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
        {aimNote(aim, effort)}
      </div>
    </>
  )
}

export function ProgressionFields(p: FieldsProps) {
  const { ex, mode, c, unit, perSide, bw, freestyle } = p
  const profile = useStore(s => s.S)
  // Bodyweight work with nothing added already climbs reps and then sets on its own (the rep ceiling
  // below), so a rule that moves a load (`needsLoad`) is not offered there. Nor is one switched off
  // in Settings, unless this exercise is on it.
  const options = offeredRules(profile, mode, c.prog).filter(
    o => !ruleOf(o)?.needsLoad || !bw || c.weight! > 0 || c.prog === o
  )
  if (options.length < 2) return null
  const active = activeRuleOf(p)
  const inc = progressionStepOf(c, mode, ex, unit)
  const canBackoff = backoffOffered(c, mode, ex, bw)
  const backoff = canBackoff && c.backoff === true
  const weightless = weightlessOf(c, mode, bw)
  const canAim = aimOffered(c, mode, ex, weightless) && freestyle !== 'add'
  const invalid = !progressionStepIsValid(inc, active, backoff, weightless)
  const stride = mode === 'reps' && perSide ? 2 : 1
  const rule = ruleOf(active)
  return (
    <>
      <h4 className="sec">{t('Progression')}</h4>
      <RuleChoice p={p} options={options} active={active} stride={stride} />
      {weightless && active !== 'off' && (
        <div className="small dim" style={{ marginBottom: 12 }}>
          {t('Nothing to add in weight here: it goes up in reps, then sets.')}
        </div>
      )}
      {(active !== 'off' || backoff) && (!weightless || climbsRange(active)) && (
        <RuleSteppers p={p} active={active} inc={inc} invalid={invalid} weightless={weightless} stride={stride} />
      )}
      {/* What the three undulating days ask for, from the reps above. */}
      {rule?.preview && (
        <div className="small dim" style={{ marginTop: -8, marginBottom: 18 }}>
          {t(...rule.preview({ ...c, id: ex.id }))}
        </div>
      )}
      {invalid && (
        <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: -10, marginBottom: 18 }}>
          {t('Enter a positive step to use this progression rule.')}
        </div>
      )}
      {canBackoff && <BackoffFields p={p} backoff={backoff} inc={inc} stride={stride} />}
      {canAim && <AimFields p={p} />}
    </>
  )
}
