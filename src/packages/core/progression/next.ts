// The next prescription for one exercise: the steps every rule shares, in order, with the rule's own
// parts (types.ts ProgressionRule) where it has them.

import { lastAcrossRoutines } from '../history.ts'
import { gymSplitView } from '../gym-split.ts'
import { CUT_WHY, FIRST_WHY, liftOf } from './lift.ts'
import { climbsReps, countStalls, isNewPlan } from './sessions.ts'
import { setsReached, withoutLoad } from './bodyweight.ts'
import { backoffAt } from '../backoff.ts'
import type { ExCfg } from '../model.ts'
import type {
  Lift,
  PastSession,
  Prescription,
  ProgressionRule,
  ProgState,
  RoutineRef,
  TrainedLift,
  Why
} from './types.ts'

const MISSES_BEFORE_DELOAD = 3

/**
 * Start again from the plan (issue #275) when the last session was built from a different one:
 * the routine's sets or reps were edited since, or the session is borrowed from another routine
 * (this one has none of its own yet, see sessionsFor) whose plan was not this one's. Its
 * numbers were judged against the old target, so they cannot say where the new one stands:
 * a bodyweight goal climbing from the old count, or a deload aimed at reps and sets the
 * routine no longer asks for. The sets and reps are the routine's own (double progression aims
 * inside its new range, from what you managed). Null when the plan still stands.
 */
function startOver(lift: Lift, last: PastSession, rule: ProgressionRule): Prescription | null {
  const { cfg, mode, policy } = lift
  const why = newPlanWhy(lift, last, rule)
  if (!why) return null
  const planned = cfg.weight ?? 0
  // The weight holds at what was last lifted, unless the plan's own weight is not the one the
  // session was built from: the same edit that turned 3 × 5 @ 100 into 3 × 10 @ 70 set 70,
  // and 102.5 × 10 is a load never lifted for those reps. A routine whose weight nobody
  // touched still carries the one it was created with, so there the history decides.
  const newWeight = planned > 0 && !!last.planned && (last.planned.weight ?? null) !== cfg.weight
  if (mode === 'reps' && !newWeight && last.weight <= 0 && climbsReps(cfg))
    return { policy, kind: 'hold', weight: 0, reps: cfg.reps || undefined, why }
  // A loaded lift logged at 0 had no weight typed in (bodyweight.ts): the plan's, if it has one.
  const weight = newWeight || !(last.weight > 0) ? planned : last.weight
  const held = weight > 0 ? { weight } : {}
  const opens = rule.restart?.({ ...lift, last }, { why, held, newWeight }) ?? { ...held, reps: cfg.reps || undefined }
  return { policy, kind: 'hold', ...opens, why }
}

function newPlanWhy({ S, cfg, routine, mode }: Lift, last: PastSession, rule: ProgressionRule): Why | null {
  // A borrowed session saved before plans were stamped is taken as a different plan.
  // With "Last time means → Any workout" (#770) another routine's session is not borrowed, it is
  // simply the last one: one line of progress across routines, so only an edit of this routine's
  // own plan restarts it. Held against the other routine's plan, Monday's 3 × 5 would restart
  // Thursday's 3 × 8 every single week.
  const elsewhere = !!routine?.id && last.rid !== routine.id
  const across = lastAcrossRoutines(S)
  const borrowed = elsewhere && !across
  // For a bodyweight climb the sets are what progression adds, so a count edited away from the one
  // it reached has to start again, whatever the rule says about sets.
  const bySets = mode === 'reps' && !(last.weight <= 0 && climbsReps(cfg)) ? rule : undefined
  const ownPlan = !across || !elsewhere
  if (!(last.planned && ownPlan ? isNewPlan(last.planned, cfg, bySets) : borrowed)) return null
  return borrowed
    ? ['First time in this routine, so starting from its own target.']
    : ['Plan changed, so starting from your new target.']
}

/**
 * The last session had sets cut and met its aims with the rest (sessions.ts `neutral`): what it asked for is
 * asked again. It earned nothing, since the sets that would say so are missing, and it missed nothing.
 */
function sameAgain(lift: TrainedLift, rule: ProgressionRule): Prescription {
  const { cfg, last, w, mode, policy } = lift
  const again = { policy, kind: 'hold' as const, why: CUT_WHY }
  if (mode === 'time') return { ...again, sec: last.goal || cfg.sec }
  const reps = last.goal || cfg.reps || undefined
  const asked = last.target.weight ?? 0
  if (!(w > 0) && climbsReps(cfg)) {
    const { reached: _reached, ...sets } = setsReached(lift)
    return { ...again, weight: 0, reps, ...sets, ...rule.again?.(lift) }
  }
  // Each set a step lighter than the one before (backoff.ts), and the first ones were cut: the heaviest done
  // stands for a heavier top set.
  const step = Number(last.target.backoffStep) || 0
  const stepped = step > 0 && w < asked && w >= backoffAt(asked, last.cut ?? 0, step) - 0.05
  const weight = stepped || !(w > 0) ? asked : w
  return { ...again, ...(weight > 0 ? { weight } : {}), reps, ...rule.again?.(lift) }
}

export function prescribe(
  state: ProgState,
  cfg: ExCfg & { id: string },
  routine: RoutineRef,
  rule: ProgressionRule
): Prescription {
  // An exercise kept per gym (#988, gym-split.ts) progresses from this gym's (or brand's)
  // sessions only: 15 kg on one cable stack says nothing about the next weight on another.
  const lift = liftOf(gymSplitView(state, cfg?.id), cfg, routine, rule)
  const { policy, sessions } = lift
  const before = rule.before?.(lift)
  if (before) return before
  const newest = sessions.at(-1)
  if (!newest) return { policy, kind: 'first', ...rule.first?.(lift), why: FIRST_WHY }
  const trainedOn = (last: PastSession): TrainedLift => ({
    ...lift,
    last,
    w: last.weight,
    stalls: countStalls(sessions, rule),
    deloadAt: rule.deloadAfter ?? MISSES_BEFORE_DELOAD
  })
  // A session with sets cut decides nothing. Under a plan edited since, the last one that did says where to start.
  if (newest.neutral && !newPlanWhy(lift, newest, rule)) return sameAgain(trainedOn(newest), rule)
  const last = sessions.findLast(s => !s.neutral) ?? newest
  const trained = trainedOn(last)
  return startOver(lift, last, rule) ?? (lift.mode === 'reps' ? withoutLoad(trained) : null) ?? rule.next(trained)
}
