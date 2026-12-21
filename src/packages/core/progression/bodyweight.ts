// Work logged with no weight on it, which is the same under every rule: there is no load to add or
// take away ("deload your push-ups to 2.5 kg" is not advice), so it climbs in reps, then in sets.

import { repStep } from '../history.ts'
import { climbsReps } from './sessions.ts'
import type { Prescription, TrainedLift } from './types.ts'

// Where adding another set of push-ups stops being progress and starts being a way to spend
// an evening. Past this the honest advice is load or a harder variation (issue #33).
export const MAX_BW_SETS = 6

/** What a session without a weight leads to, or null when the last one had a weight. */
export function withoutLoad(lift: TrainedLift): Prescription | null {
  const { cfg, w, policy } = lift
  if (w > 0) return null
  // The trigger is work with no load to enter logged without one (climbsReps): a dip done with a
  // belt has a load to progress and belongs to the rule itself.
  if (climbsReps(cfg)) return climb(lift)
  // A loaded lift logged at 0 had its weight never typed in: a quick-added exercise starts at
  // 0 kg. Climbing its reps as though it were a push-up turned a 2 × 10 bench into 2 × 11, 12…
  // There is nothing to progress from, so it asks for the weight: the plan's, when it has one.
  const planned = cfg.weight ?? 0
  return {
    policy,
    kind: 'hold',
    ...(planned > 0 ? { weight: planned } : {}),
    why: ['No weight logged last time. Enter what you lift and progression takes it from there.']
  }
}

// The set count this has reached: the plan's, or more once the ceiling below added sets.
// Read off the last session's target, or the added set lasted one session and the next
// clean one dropped back to the plan's count (issue #33 means it to stay). Only a session
// that stamped its plan can say so: this plan, or it would have started over (next.ts). An older
// one's target may hold a set count from a plan cut since, and it would be kept for good.
export function setsReached({ cfg, last }: Pick<TrainedLift, 'cfg' | 'last'>): { reached: number; sets?: number } {
  const planSets = Math.max(1, cfg.sets || 1)
  const reached = last.planned ? Math.max(planSets, last.target?.sets || 0) : planSets
  return reached > planSets ? { reached, sets: reached } : { reached }
}

function climb({ cfg, last, policy }: TrainedLift): Prescription {
  const goal = last.goal || cfg.reps || 0
  const { reached, ...keep } = setsReached({ cfg, last })
  if (!last.ok || goal <= 0)
    return {
      policy,
      kind: 'hold',
      weight: 0,
      reps: goal || undefined,
      ...keep,
      why: ['Bodyweight: same target again until every set is clean.']
    }
  const top = cfg.repsMax && cfg.repsMax > 0 ? cfg.repsMax : 0
  if (top > 0 && goal >= top) {
    const added = addSet(cfg.reps || top, top, goal, reached)
    return { policy, weight: 0, ...(added.kind === 'hold' ? keep : {}), ...added }
  }
  // Unilateral work steps by two, so the total stays even and both sides get the rep.
  const next = goal + repStep(cfg)
  return {
    policy,
    kind: 'up',
    weight: 0,
    reps: next,
    ...keep,
    why: ['Bodyweight: every rep last time, so go for {0} this time.', next]
  }
}

// A ceiling turns "+1 rep forever" into a plan (issue #33). Past the top of the range the
// reps go back to the bottom and a set is added instead, which is how bodyweight work
// actually progresses once a set of 30 push-ups stops being a strength stimulus.
function addSet(planReps: number, top: number, goal: number, reached: number): Omit<Prescription, 'policy'> {
  const sets = reached + 1
  const bottom = Math.max(1, Math.min(planReps, top))
  if (sets <= MAX_BW_SETS)
    return {
      kind: 'up',
      reps: bottom,
      sets,
      why: ['{0} reps in every set! Add a set and go back to {1}.', goal, bottom]
    }
  // Out of sets worth adding: more volume is no longer the answer, load or a harder
  // variation is, and that is a decision for a person, not a rule.
  return {
    kind: 'hold',
    reps: goal,
    why: ['{0} sets of {1}. Time to add weight or try a harder variation.', reached, goal]
  }
}
