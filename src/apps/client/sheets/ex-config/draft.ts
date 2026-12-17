import type { State, ExCfg, Exercise, Routine } from '@forklift/core/model'
import { exView } from '@forklift/core/ex-unit'
import { modeOf, isBw, isPerSide } from '@forklift/core/history'
import { usesBands } from '@forklift/core/bands'
import { climbsRange, policyFor, profileRule, ruleOf } from '@forklift/core/progression'
import { isPyramid } from '@forklift/core/pyramid'
import { normalizeRepRange } from '@forklift/core/rep-range'
import {
  progressionStepIsValid,
  progressionStepOf,
  backoffOffered,
  weightlessOf,
  type SetCfg
} from '../ProgressionFields.tsx'

/** What the exercise settings sheet was opened on, and the settings as they stand on it. */
export interface DraftInput {
  ex: Exercise
  /** The profile as stored; `st` below reads it in the exercise's own weight unit. */
  live: State
  c: ExCfg
  setC: SetCfg
  routine?: Routine | null
  freestyle: 'add' | 'edit' | false
  /** The exercise can be logged as cardio (minutes and speed). */
  cardioEx: boolean
}

export type Draft = ReturnType<typeof draftOf>
/** Every section of the sheet takes the draft and shows its part of it. */
export interface SectionProps {
  d: Draft
}

/** The settings on the sheet, with what its sections and its save read from them. */
export function draftOf({ ex, live, c, setC, routine, freestyle, cardioEx }: DraftInput) {
  const st = exView(live, ex.id)
  // Cardio keeps its own duration+speed form; the reps/time choice (issue #16) is offered for
  // everything else, which is where the gap was — planks, hangs, wall sits, loaded carries.
  // A cardio exercise gets Cardio as a third choice, and a slot that picked Reps or Time says so
  // in its `mode` (modeOf reads it before the body part).
  const mode = modeOf({ ...c, id: ex.id })
  const cardio = cardioEx && mode === 'cardio'
  // Both default from the dataset and are then whatever the config says — see isBw.
  const bw = !cardio && isBw({ ...c, id: ex.id })
  const perSide = isPerSide(c)
  // Bands per set (core/bands.ts): the exercise's own say lives in S.bandEx, for every slot of it.
  const bandsByEq = usesBands({}, ex.id)
  const bandsOn = mode === 'reps' && usesBands(live, ex.id)
  // Pyramid sets: one rep target per set, in place of the flat Sets × Reps (CONTEXT.md).
  const pyramid = mode === 'reps' && isPyramid({ ...c, mode })
  // Freestyle follows no rule unless one is picked on the exercise mid-workout (ProgressionFields, #910).
  const ruleless = !routine && (freestyle === 'add' || (freestyle === 'edit' && !c.prog))
  const policy = ruleless ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, profileRule(st))
  const stepInvalid = !progressionStepIsValid(
    progressionStepOf(c, mode, ex, st.unit),
    policy,
    c.backoff === true && backoffOffered(c, mode, ex, bw),
    weightlessOf(c, mode, bw)
  )
  // Both climb a range: the flat Reps stepper gives way to "Reps from" / "Reps up to".
  const ranged = mode === 'reps' && climbsRange(policy)
  return {
    ex,
    live,
    st,
    c,
    setC,
    routine,
    freestyle,
    cardioEx,
    mode,
    cardio,
    bw,
    perSide,
    bandsByEq,
    bandsOn,
    pyramid,
    ranged,
    rule: ruleOf(policy),
    /** The progression step is missing or wrong, so the sheet can't be saved yet. */
    stepInvalid
  }
}

/** Reps held to the range a climbing rule needs ("Reps from", "Reps up to"); any other rule leaves them. */
export const heldToRange = (
  cfg: ExCfg,
  mode: string,
  { ex, st, routine }: Pick<Draft, 'ex' | 'st' | 'routine'>
): ExCfg =>
  climbsRange(policyFor({ ...cfg, id: ex.id }, routine, mode, profileRule(st)))
    ? { ...cfg, ...normalizeRepRange(cfg.reps, cfg.repsMin, isPerSide(cfg) ? 2 : 1) }
    : cfg
