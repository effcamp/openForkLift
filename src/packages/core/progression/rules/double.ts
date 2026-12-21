import { repStep } from '../../history.ts'
import { backOff, epleyDeload, heldForEffort, nextWeight, raisedEarly, repRangeOf } from '../lift.ts'
import { runBefore } from '../sessions.ts'
import type { ExCfg } from '../../model.ts'
import type { PastSession, ProgressionRule, Restart } from '../types.ts'

/**
 * The reps a rep range opens an edited or borrowed plan at: one more than managed, inside the range.
 * A new weight starts at the bottom, the way a raise does: the reps managed were managed at another load.
 */
export function restartReps(cfg: ExCfg, last: PastSession, { newWeight }: Restart, lastGoal?: number): number {
  const { reps: top, repsMin: bottom } = repRangeOf(cfg, lastGoal)
  // A short workout stands for the reps it asked for, not for having managed them.
  const step = last.short ? 0 : repStep(cfg)
  return newWeight ? bottom : Math.min(top, Math.max(bottom, (last.low ?? 0) + step))
}

export const double: ProgressionRule = {
  id: 'double',
  name: 'Double progression',
  description:
    'Work up through a rep range at the same weight. Reach the top of the range in every set and the weight goes up, reps back to the bottom.',
  modes: ['reps'],
  deloadAfter: 3,
  climbsRange: true,
  deloadPercent: true,
  ignoresSets: true,
  restart: ({ cfg, last }, from) => ({ ...from.held, reps: restartReps(cfg, last, from, last.goal) }),
  // It asks for less than it grades against: the aim climbs from the bottom of the range, while `ok`
  // needs the top. So beating the best at this weight counts as progress; without it a range wider
  // than two reps would deload someone who is getting better. Only the current run at this weight
  // counts: rebuilding after a deload must not be measured against the reps managed before it.
  progressed(sessions, i) {
    const run = runBefore(sessions, i, s => s.low ?? 0)
    return run.length > 0 && (sessions[i]?.low ?? 0) > Math.max(...run)
  },
  next(lift) {
    const { cfg, last, w, stalls, deloadAt, policy } = lift
    const { reps: top, repsMin: bottom } = repRangeOf(cfg, last.goal)
    const low = last.low ?? 0
    // `last.ok` only means "matched whatever was recorded as this session's target", and that
    // target can sit below the top of the range: the bottom stamped after a raise, or a count
    // from before the exercise moved to double progression. Hitting it is compliance with that
    // session, not "reached the top". Double progression must not add weight until every set
    // actually reaches the top of the range (issue #278).
    if (last.ok && low >= top) return nextWeight(lift, { top, bottom })
    const early = low >= bottom ? raisedEarly(lift, bottom) : null
    if (early) return early
    if (stalls >= deloadAt) return epleyDeload(lift, true) ?? backOff(lift, { reps: bottom })
    const held = heldForEffort(lift, { reps: Math.min(top, Math.max(bottom, low)) })
    if (held) return held
    const aim = Math.min(top, Math.max(bottom, low + repStep(cfg)))
    return { policy, kind: 'hold', weight: w, reps: aim, why: ['Same weight, aim for {0} reps this time.', aim] }
  }
}
