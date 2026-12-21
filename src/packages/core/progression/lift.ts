// One exercise as the rules see it, and the steps they share: what harder and lighter mean for it,
// a raise, a deload, and the effort it felt like.

import { modeOf, isPerSide, isBw, repStep } from '../history.ts'
import { isAssisted } from '../exercises.ts'
import { normalizeRepRange } from '../rep-range.ts'
import { overTarget, rpeTargetOf } from '../effort-target.ts'
import { ownedWeightsFor, ownedKindFor, ownedUp, ownedDeload } from '../dumbbells.ts'
import {
  addStep,
  deloadFactorOf,
  deloadTo,
  DEFAULT_SEC_INCREMENT,
  DELOAD_FACTOR,
  selectDeloadCandidate,
  weightIncrement
} from './steps.ts'
import { sessionsFor } from './sessions.ts'
import type { ExCfg } from '../model.ts'
import type {
  Lift,
  Maybe,
  PastSession,
  Prescription,
  ProgressionRule,
  ProgState,
  RoutineRef,
  TrainedLift,
  Why
} from './types.ts'

export const FIRST_WHY: Why = ['Nothing logged yet, so this session sets the baseline.']
// Said of a target that stays because sets were cut (cut-sets.ts), or the workout was short on time.
const CUT_WHY: Why = ['Sets were cut last time, so the same target again.']
const SHORT_WHY: Why = ['Last time was a short workout, so the same target again.']
export const againWhy = (last: PastSession): Why => (last.short ? SHORT_WHY : CUT_WHY)

export function liftOf(S: ProgState, cfg: ExCfg & { id: string }, routine: RoutineRef, rule: ProgressionRule): Lift {
  const mode = modeOf(cfg)
  const unit = S.unit || 'kg'
  // An assistance machine progresses downwards: the stack carries part of your weight, so the
  // reward for a clean session is less help, and a stall means taking more (issue #232). Only
  // the direction changes: the step, the grid and the stall counting are the same.
  const assisted = isAssisted(cfg)
  return {
    S,
    cfg,
    routine,
    policy: rule.id,
    mode,
    unit,
    inc: mode === 'time' ? (cfg.inc && cfg.inc > 0 ? cfg.inc : DEFAULT_SEC_INCREMENT) : weightIncrement(cfg, unit),
    assisted,
    // The dumbbells you own (issue #376, dumbbells.ts), when the profile has listed them and
    // this is a dumbbell lift: a raise goes to the next bell up (a double jump two up), a deload
    // to the owned bell nearest the deload target, and at the heaviest bell the weight holds.
    // Without a list, null, and the increment's grid decides as it always did. A machine with its
    // own stack listed (#688) walks that list the same way.
    owned: mode === 'reps' && !assisted ? ownedWeightsFor(S, cfg) : null,
    // The routine's own sessions of this exercise, or the exercise's whole history when the
    // routine has none yet (issue #216), see sessionsFor.
    sessions: sessionsFor(S, cfg.id, cfg, routine?.id).filter(s => s.mode === mode)
  }
}

/**
 * The weight a session with sets cut leaves standing (sessions.ts `neutral`): what it asked for, or more when
 * more was lifted. Never less, since the set that was cut may have been the heaviest one.
 */
export function keptWeight({ assisted }: Lift, { weight: lifted, target }: PastSession): number {
  const asked = target.weight ?? 0
  if (!(lifted > 0) || !(asked > 0)) return Math.max(lifted, asked)
  return assisted ? Math.min(lifted, asked) : Math.max(lifted, asked)
}

/** The rep range of a rule that climbs one: the plan's, or around what was last asked for. */
export const repRangeOf = (cfg: ExCfg, lastGoal?: number): { reps: number; repsMin: number } =>
  normalizeRepRange(cfg.reps || lastGoal || 10, cfg.repsMin, repStep(cfg))

/** The weight `steps` raises up, and how far that is: over owned bells the distance to the bell it lands on. */
export function raise({ w, inc, assisted, owned }: TrainedLift, steps: number = 1): { weight: number; by: number } {
  if (assisted) return { weight: Math.max(0, addStep(w, -inc * steps, inc)), by: inc * steps }
  if (!owned) return { weight: addStep(w, inc * steps, inc), by: inc * steps }
  const weight = ownedUp(owned, w, steps) ?? w
  return { weight, by: Math.round((weight - w) * 100) / 100 }
}

/** The weight a deload goes back to: lighter, or more help on an assistance machine. */
export const easier = ({ w, inc, assisted, owned }: TrainedLift): number =>
  assisted ? addStep(w, inc, inc) : owned ? ownedDeload(owned, w, DELOAD_FACTOR) : deloadTo(w, inc)

/** At the heaviest bell there is nothing to raise to: the weight holds and the line says why. Null below it. */
export function toppedOut(lift: TrainedLift, extra: Partial<Prescription> = {}): Prescription | null {
  const { S, cfg, w, unit, owned, policy } = lift
  if (!owned || ownedUp(owned, w) != null) return null
  return {
    policy,
    kind: 'hold',
    weight: w,
    ...extra,
    // A machine's own stack (#688) walks the same way; only the line at the top says which it is.
    why:
      ownedKindFor(S, cfg) === 'stack'
        ? ['That’s the whole stack: {0} {1} is the heaviest it goes, so the weight stays.', w, unit]
        : ['You’ve outgrown the rack: {0} {1} is your heaviest dumbbell, so the weight stays.', w, unit]
  }
}

/** A step back after too many misses, for the rules that say it the same way. */
export function backOff(lift: TrainedLift, extra: Partial<Prescription>): Prescription {
  const { policy, stalls, unit, assisted } = lift
  const weight = easier(lift)
  return {
    policy,
    kind: 'deload',
    weight,
    ...extra,
    why: assisted
      ? ['Stuck for {0} sessions. Back to {1} {2} of help, then build up again.', stalls, weight, unit]
      : ['Stuck for {0} sessions. Deload to {1} {2}.', stalls, weight, unit]
  }
}

/**
 * A deload that keeps the work near the estimated max, less the deload factor, or null where that
 * does not apply: only externally loaded rep work. It keeps the prescribed target from the session
 * that stalled (falling back field by field to the current config), while the logged weight remains
 * the hard upper bound for the selected candidate.
 */
export function epleyDeload(lift: TrainedLift, climbsRange: boolean): Prescription | null {
  const { cfg, last, w, inc, owned, unit, stalls, policy } = lift
  // Epley reads load as the work done; on an assistance machine it is the work taken away.
  if (lift.assisted) return null
  const target = stalledTarget(cfg, last.target)
  // Rest-pause rows have burst reps rather than an independent rep prescription. Warm-up rows
  // are already removed by readSession; bodyweight (including added-weight bodyweight) stays
  // on the ordinary non-load progression path.
  if (isBw(target) || target.intensifier?.type === 'restpause') return null
  const candidate = selectDeloadCandidate({
    currentWeight: w,
    targetWeight: target.weight,
    targetReps: target.reps,
    step: inc,
    factor: deloadFactorOf(cfg),
    reps: target.reps,
    repsMin: climbsRange ? target.repsMin : undefined,
    perSide: isPerSide(target),
    owned
  })
  if (!candidate) return null
  const { weight, reps } = candidate
  return {
    policy,
    kind: 'deload',
    weight,
    reps,
    sets: target.sets,
    target1RM: candidate.target1RM,
    deloadFactor: candidate.factor,
    why:
      weight >= w
        ? ['Stuck for {0} sessions. Hold {1} {2} and use {3} reps.', stalls, weight, unit, reps]
        : ['Stuck for {0} sessions. Epley deload to {1} {2} for {3} reps.', stalls, weight, unit, reps]
  }
}

function stalledTarget(cfg: ExCfg, previous: Maybe<ExCfg>): ExCfg {
  const had = previous ?? {}
  return {
    ...cfg,
    ...had,
    weight: had.weight ?? cfg.weight,
    reps: had.reps ?? cfg.reps,
    repsMin: had.repsMin ?? cfg.repsMin,
    // The sets are always the plan's: a loaded lift never gets a set count from progression,
    // so an older one here can only be a plan since edited, and would grow the session back.
    sets: cfg.sets ?? had.sets,
    bodyweight: had.bodyweight ?? cfg.bodyweight,
    side: had.side ?? cfg.side,
    intensifier: had.intensifier ?? cfg.intensifier
  }
}

/** How far under the target effort a session has to be to earn its weight early. */
const EASY_BY = 2

/**
 * The effort the plan aims for (`cfg.rpeTarget`, effort-target.ts), against what the first rated
 * set felt like. Reps made at more than that effort do not earn weight yet; well under it, with
 * every set in the rep range, the weight goes up without waiting for the top of the range.
 * Without a target or a rating neither is true and every rule reads as if there were no effort.
 */
function effortOf({ cfg, last, assisted }: TrainedLift): { aim: number; felt: number; hard: boolean; easy: boolean } {
  const aim = assisted ? null : rpeTargetOf(cfg)
  const felt = last.rpe ?? null
  const easy = aim != null && felt != null && (last.count ?? 0) >= (cfg.sets || 1) && felt <= aim - EASY_BY
  return { aim: aim ?? 0, felt: felt ?? 0, hard: overTarget(felt, aim), easy }
}

/** The same weight again, when the last session was harder than the plan's effort. Null when it was not. */
export function heldForEffort(lift: TrainedLift, extra: Partial<Prescription> = {}): Prescription | null {
  const { aim, felt, hard } = effortOf(lift)
  if (!hard) return null
  return {
    policy: lift.policy,
    kind: 'hold',
    weight: lift.w,
    ...extra,
    why: ['That was RPE {0}, over your target of {1}. Same weight again.', felt, aim]
  }
}

/** More weight before the top of the range, when the last session was well under the plan's effort. Null when it was not. */
export function raisedEarly(lift: TrainedLift, reps: number): Prescription | null {
  const { aim, felt, easy } = effortOf(lift)
  if (!easy || toppedOut(lift)) return null
  const { weight } = raise(lift)
  return {
    policy: lift.policy,
    kind: 'up',
    weight,
    reps,
    why: [
      'Only RPE {0}, with a target of {1}. {2} {3} more already, back to {4} reps.',
      felt,
      aim,
      Math.round((weight - lift.w) * 100) / 100,
      lift.unit,
      reps
    ]
  }
}

/** The weight goes up and the reps go back to the bottom: the top of a rep range was reached in every set. */
export function nextWeight(lift: TrainedLift, { top, bottom }: { top: number; bottom: number }): Prescription {
  const stay = toppedOut(lift, { reps: top }) ?? heldForEffort(lift, { reps: top })
  if (stay) return stay
  const { weight, by } = raise(lift)
  return {
    policy: lift.policy,
    kind: 'up',
    weight,
    reps: bottom,
    why: lift.assisted
      ? ['Top of the rep range in every set. {0} {1} less help, back to {2} reps.', by, lift.unit, bottom]
      : ['Top of the rep range in every set. {0} {1} more, back to {2} reps.', by, lift.unit, bottom]
  }
}
