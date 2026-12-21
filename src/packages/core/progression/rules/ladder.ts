// The skill ladder (../ladders.ts): reps climb one at a time while every set is clean, at the
// top of the range every set has to hit it, and then the plan names the next rung (`next`, an
// exercise id) for the workout to offer. The reps start at the bottom on the new rung (a new
// exercise has its own history). No deload: a missed session just repeats. A weighted rung
// (a belt, a vest) keeps its weight; nothing here ever adds any.

import { repStep } from '../../history.ts'
import { nextRung } from '../../ladders.ts'
import { normalizeRepRange } from '../../rep-range.ts'
import { againWhy, FIRST_WHY, keptWeight } from '../lift.ts'
import type { Lift, Prescription, ProgressionRule } from '../types.ts'

export const LADDER_TOP = 12
export const LADDER_BOTTOM = 5

// Every set at the top of the range: the next rung, when there is one.
function topOfRung({ S, cfg, policy }: Lift, weight: { weight?: number }, reps: number): Prescription {
  const next = nextRung(S, cfg.id)
  return next
    ? {
        policy,
        kind: 'ladder',
        ...weight,
        reps,
        next,
        why: ['Every set at {0}. You’re ready for the next rung.', reps]
      }
    : {
        policy,
        kind: 'hold',
        ...weight,
        reps,
        why: ['Top of the ladder. Add weight, slow the tempo or make your own next rung.']
      }
}

function rungOf(lift: Lift): Prescription {
  const { cfg, policy, sessions } = lift
  const last = sessions.at(-1)
  // Per-side work steps by two, so the total stays even and each side gets whole reps.
  const k = repStep(cfg)
  const most = cfg.reps || LADDER_TOP
  const range = normalizeRepRange(most, cfg.repsMin ?? Math.min(LADDER_BOTTOM, Math.max(1, most - 1)), k)
  if (!last)
    return {
      policy,
      kind: 'first',
      reps: range.repsMin,
      rowReps: Array<number>(Math.max(1, cfg.sets || 1)).fill(range.repsMin),
      why: FIRST_WHY
    }
  const load = last.neutral ? keptWeight(lift, last) : last.weight
  const weight = load > 0 ? { weight: load } : {}
  // An odd goal (stamped before this step, or from a plain range) rounds down to a whole pair.
  const goal = Math.max(range.repsMin, Math.min(range.reps, Math.floor((last.goal || range.repsMin) / k) * k))
  if (last.neutral) return { policy, kind: 'hold', ...weight, reps: goal, why: againWhy(last) }
  if (!last.ok)
    return { policy, kind: 'hold', ...weight, reps: goal, why: ['Not every set made {0} yet. Same again.', goal] }
  if (goal >= range.reps) return topOfRung(lift, weight, range.reps)
  return { policy, kind: 'up', ...weight, reps: goal + k, why: ['Every set hit {0}. One more rep each.', goal] }
}

export const ladder: ProgressionRule = {
  id: 'ladder',
  name: 'Skill ladder',
  description:
    'For bodyweight skills. One more rep each clean session up to the top of the range, then the next, harder variation of the ladder, back at the bottom.',
  modes: ['reps'],
  // Its own steps from the first session on: none of the shared ones apply.
  before: rungOf,
  next: rungOf
}
