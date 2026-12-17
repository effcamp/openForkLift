import { repStep } from '../../history.ts'
import { backOff, epleyDeload, heldForEffort, nextWeight, raisedEarly, repRangeOf } from '../lift.ts'
import { restartReps } from './double.ts'
import type { Prescription, ProgressionRule, TrainedLift } from '../types.ts'

// Every set hit the aim, below the top of the range: one rep more.
function climb(lift: TrainedLift, aim: number, top: number, bottom: number): Prescription {
  const other = heldForEffort(lift, { reps: aim }) ?? raisedEarly(lift, bottom)
  if (other) return other
  const reps = Math.min(top, aim + repStep(lift.cfg))
  return {
    policy: lift.policy,
    kind: 'hold',
    weight: lift.w,
    reps,
    why: ['Every set hit {0}. Same weight, {1} reps this time.', aim, reps]
  }
}

// Double progression with every set together: a range starts at its bottom, and all sets have to
// hit the aim before it moves.
export const steady: ProgressionRule = {
  id: 'steady',
  name: 'Steady double progression',
  description:
    'Work up a rep range one rep at a time. Every set has to hit the target before it moves, and at the top of the range the weight goes up.',
  modes: ['reps'],
  deloadAfter: 3,
  climbsRange: true,
  deloadPercent: true,
  ignoresSets: true,
  first({ cfg }) {
    const reps = repRangeOf(cfg).repsMin
    return { reps, rowReps: Array<number>(Math.max(1, cfg.sets || 1)).fill(reps) }
  },
  restart: ({ cfg, last }, from) => ({ ...from.held, reps: restartReps(cfg, last, from, last.goal) }),
  next(lift) {
    const { cfg, last, w, stalls, deloadAt, policy } = lift
    const { reps: top, repsMin: bottom } = repRangeOf(cfg, last.goal)
    // The target the last session was held to, inside today's range: a session from before the
    // switch to this rule held to the top of the range starts where it stands.
    const aim = Math.min(top, Math.max(bottom, last.goal || bottom))
    if (last.ok) return aim >= top ? nextWeight(lift, { top, bottom }) : climb(lift, aim, top, bottom)
    if (stalls >= deloadAt) return epleyDeload(lift, true) ?? backOff(lift, { reps: bottom })
    return {
      policy,
      kind: 'hold',
      weight: w,
      reps: aim,
      why: [
        'Not every set reached {0} yet. Same weight and target again ({1} of {2} to go).',
        aim,
        deloadAt - stalls,
        deloadAt
      ]
    }
  }
}
