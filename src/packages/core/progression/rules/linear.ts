import { easier, epleyDeload, heldForEffort, raise, toppedOut } from '../lift.ts'
import type { Prescription, ProgressionRule, TrainedLift } from '../types.ts'

/** Every rep made: more weight. `steps` is how many raises a session earned. */
export function raiseWhenClean(lift: TrainedLift, steps: number = 1): Prescription {
  const stay = toppedOut(lift) ?? heldForEffort(lift)
  if (stay) return stay
  const { policy, unit, last, assisted } = lift
  const { weight, by } = raise(lift, steps)
  return {
    policy,
    kind: 'up',
    weight,
    why:
      steps > 1
        ? ['Last set hit {0} reps, twice the target! Take a double jump of {1} {2}.', last.amrap ?? 0, by, unit]
        : assisted
          ? ['Every rep last time. {0} {1} less help.', by, unit]
          : ['Every rep last time. {0} {1} more.', by, unit]
  }
}

/** Reps missed: the same weight again, until there were enough misses to back off. */
export function holdOrReset(lift: TrainedLift): Prescription {
  const { policy, unit, stalls, deloadAt, assisted, w } = lift
  if (stalls < deloadAt)
    return {
      policy,
      kind: 'hold',
      weight: w,
      why: ['Missed reps last time. Same weight again ({0} of {1} to go).', deloadAt - stalls, deloadAt]
    }
  const weight = easier(lift)
  return {
    policy,
    kind: 'deload',
    weight,
    why: assisted
      ? ['Missed reps. {0} {1} of help while you build back up.', weight, unit]
      : stalls > 1
        ? ['Missed reps {0} sessions running. Reset to {1} {2} and work back up.', stalls, weight, unit]
        : ['Missed reps. Reset to {0} {1} and work back up.', weight, unit]
  }
}

export const linear: ProgressionRule = {
  id: 'linear',
  name: 'Linear progression',
  description: 'Hit every rep in every set and the weight goes up. Repeated misses trigger a deload.',
  modes: ['reps'],
  deloadAfter: 3,
  deloadPercent: true,
  next(lift) {
    if (lift.last.ok) return raiseWhenClean(lift)
    return (lift.stalls >= lift.deloadAt ? epleyDeload(lift, false) : null) ?? holdOrReset(lift)
  }
}
