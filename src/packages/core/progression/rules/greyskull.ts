import { holdOrReset, raiseWhenClean } from './linear.ts'
import type { ProgressionRule } from '../types.ts'

// The final set is taken to failure: double the target reps there and you have earned a double jump.
export const greyskull: ProgressionRule = {
  id: 'greyskull',
  name: 'Greyskull LP',
  description:
    'Two straight sets plus a final set taken to failure. Beat the target on that set and the weight goes up (twice as much if you double the reps). One failure resets 10 %.',
  modes: ['reps'],
  deloadAfter: 1,
  // The final set is taken to failure by design, so choosing the rule switches "Last set to failure"
  // on too, unless it was already decided. A plan saved before stays what it was.
  opensWith: (cfg, chosen) => (chosen && cfg.lastToFailure == null ? { ...cfg, lastToFailure: true } : cfg),
  next(lift) {
    const { last } = lift
    if (!last.ok) return holdOrReset(lift)
    return raiseWhenClean(lift, last.goal > 0 && (last.amrap ?? 0) >= last.goal * 2 ? 2 : 1)
  }
}
