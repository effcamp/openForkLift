// Undulating days (daily undulating periodisation).
//
// Three kinds of day in turn, medium → heavy → light → medium …: the plan's reps, about 60 % of
// them, and about 150 % of them. The day a session was is stamped on its target (`target.dup`,
// 0..2), so the next one is simply the one after it. It reads the exercise's whole history, not
// one routine's: undulating is usually one lift spread over the week's different days, and three
// routines would otherwise each run their own rotation.
// The weight is never stored either. It comes from the best estimated max (Epley, on the weakest
// set) of the last three loaded sessions, at about two reps in reserve for the day's reps, on the
// load grid. More reps at the same weight raise that estimate, so the weights climb with you, and
// one bad day does not drag the next ones down.
// Idea and first version of the extra progression templates by giulioleuci (#823 to #825).

import { isPerSide, repStep } from '../../history.ts'
import { ownedAround } from '../../dumbbells.ts'
import { FIRST_WHY } from '../lift.ts'
import { sessionsFor } from '../sessions.ts'
import { epley1RM, round1, snapWeight } from '../steps.ts'
import { holdOrReset, raiseWhenClean } from './linear.ts'
import type { ExCfg } from '../../model.ts'
import type { Lift, Maybe, Prescription, ProgressionRule, SessionRead } from '../types.ts'

export const DUP_DAYS = ['medium', 'heavy', 'light']
const DUP_RIR = 2
const DUP_LOOKBACK = 3
/** The reps of one undulating day, from the plan's reps; per-side work stays even. */
export function dupReps(cfg: Maybe<ExCfg>, day: string | undefined): number {
  const stride = repStep(cfg ?? {})
  const base = Math.max(stride, Math.round(Number(cfg?.reps)) || 8)
  const f = day === 'heavy' ? 0.6 : day === 'light' ? 1.5 : 1
  return Math.max(stride, Math.round((base * f) / stride) * stride)
}
/** Which undulating day comes next: the one after the last stamped session, else the medium day. */
export function dupDayIndex(sessions: readonly Maybe<SessionRead>[]): number {
  for (let i = sessions.length - 1; i >= 0; i--) {
    const d = sessions[i]?.target?.dup
    if (d != null && Number.isInteger(d) && d >= 0 && d < DUP_DAYS.length) return (d + 1) % DUP_DAYS.length
  }
  return 0
}
/** The best estimated max of the last few loaded sessions, or null. */
export function recentEstimatedMax(
  sessions: readonly SessionRead[],
  perSide: boolean = false,
  lookback: number = DUP_LOOKBACK
): number | null {
  const loaded = sessions.filter(s => s.mode === 'reps' && s.weight > 0 && (s.low ?? 0) > 0).slice(-lookback)
  const est = loaded
    .map(s => epley1RM(s.weight, perSide ? (s.low ?? 0) / 2 : s.low))
    .filter((v): v is number => v != null && v > 0)
  return est.length ? Math.max(...est) : null
}

const DAY_WHY = [
  'Medium day: {0} reps at {1} {2}, from your estimated max of {3} {2}.',
  'Heavy day: {0} reps at {1} {2}, from your estimated max of {3} {2}.',
  'Light day: {0} reps at {1} {2}, from your estimated max of {3} {2}.'
]

/** The weight for `reps` with a couple left in reserve, on the load grid or the nearest owned one. */
function weightFor({ cfg, inc, owned }: Lift, max: number, reps: number): number {
  const ideal = max / (1 + ((isPerSide(cfg) ? reps / 2 : reps) + DUP_RIR) / 30)
  if (!owned) return Math.max(inc, snapWeight(ideal, inc))
  const near = ownedAround(ideal, owned, Math.max(...owned))
  return near.length ? near.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a)) : (owned[0] ?? 0)
}

/**
 * The day's prescription, or null to fall back to the shared steps: nothing loaded yet (a bodyweight
 * lift climbs reps, a first session sets the baseline) or an assistance machine, whose "max" would be
 * the help it gives.
 */
function dayOf(lift: Lift): Prescription | null {
  const { S, cfg, policy, unit, assisted } = lift
  if (assisted) return null
  const all = sessionsFor(S, cfg.id, cfg, null).filter(s => s.mode === 'reps')
  const dup = dupDayIndex(all)
  const reps = dupReps(cfg, DUP_DAYS[dup])
  // A session with sets cut (cut-sets.ts) had its day, but its fewer, fresher sets are no measure of the max.
  const judged = all.filter(s => !s.neutral)
  const max = recentEstimatedMax(judged.length ? judged : all, isPerSide(cfg))
  if (max == null || !(max > 0)) {
    if (all.length && !((all.at(-1)?.weight ?? 0) > 0)) return null
    return { policy, kind: 'first', dup, reps, why: FIRST_WHY }
  }
  const weight = weightFor(lift, max, reps)
  // Compared with the last session of the same kind of day: that is what "up" means here.
  const prev = all.findLast(s => s.target?.dup === dup && s.weight > 0)
  const kind = prev && weight > prev.weight + 1e-9 ? 'up' : 'hold'
  return { policy, kind, dup, weight, reps, why: [DAY_WHY[dup] ?? '', reps, weight, unit, round1(max)] }
}

export const undulating: ProgressionRule = {
  id: 'undulating',
  name: 'Undulating days',
  description:
    'Each session rotates: a medium day at your reps, a heavy day with fewer, a light day with more. The weights come from your estimated max, so they climb as you get stronger.',
  modes: ['reps'],
  needsLoad: true,
  preview: cfg => [
    'Medium {0} reps · heavy {1} · light {2}',
    dupReps(cfg, 'medium'),
    dupReps(cfg, 'heavy'),
    dupReps(cfg, 'light')
  ],
  before: dayOf,
  // An assistance machine has no day of its own: it goes up and down as under linear progression.
  next: lift => (lift.last.ok ? raiseWhenClean(lift) : holdOrReset(lift))
}
