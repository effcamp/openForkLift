// Triple progression (issue #179).
//
// Reps, then sets, then load. `sets` is where a cycle starts (the base sets), `setsMax` where it
// tops out, and the rep range is double progression's (`repsMin`..`reps`). The base sets climb
// together from the bottom of the range to the top; then one set is added at the bottom and
// climbs alone to the top, then the next, until `setsMax` sets all sit at the top. Then the
// weight goes up and it starts over at the base sets and the bottom of the range:
//   3 × 8 → … → 3 × 12 → 12, 12, 12, 8 → … → 4 × 12 → … → 5 × 12 → +2.5 kg, 3 × 8
// Like everything here it is derived, never stored: each session carries the per-set aim it was
// built with (`target.rowReps`), and the next one is read off that and what was lifted.
// Without a `setsMax` above the base sets it is double progression with per-set aims.

import { isPerSide, repStep } from '../../history.ts'
import { easier, heldForEffort, raise, repRangeOf } from '../lift.ts'
import { deloadFactorOf, deloadTarget1RM, positiveGridAround } from '../steps.ts'
import { runBefore } from '../sessions.ts'
import { restartReps } from './double.ts'
import type { ExCfg } from '../../model.ts'
import type { Maybe, Prescription, PrescriptionKind, ProgressionRule, SessionRead, TrainedLift, Why } from '../types.ts'

export const MAX_TRIPLE_SETS = 10
export function tripleSetsOf(cfg: Maybe<ExCfg>): { setsMin: number; setsMax: number } {
  const setsMin = Math.max(1, Math.round(Number(cfg?.sets)) || 1)
  const setsMax = Math.max(setsMin, Math.min(MAX_TRIPLE_SETS, Math.round(Number(cfg?.setsMax)) || setsMin))
  return { setsMin, setsMax }
}
// The per-set aim a session was asked for. A session from before triple (or a policy switch with
// no plan stamped to tell) has only its flat target: that many sets at those reps.
function tripleRowsOf(
  session: Maybe<SessionRead>,
  setsMin: number,
  setsMax: number,
  range: { reps: number; repsMin: number }
): number[] {
  const own = session?.target?.rowReps
  if (Array.isArray(own) && own.length) return own.map(r => Math.max(0, r || 0))
  const n = Math.min(setsMax, Math.max(setsMin, session?.target?.sets || setsMin))
  const reps = Math.min(range.reps, Math.max(range.repsMin, session?.target?.reps || session?.goal || range.repsMin))
  return Array<number>(n).fill(reps)
}
// The number a session moves under triple progression: the weakest base set while the base sets
// climb together (all aims equal), else the set that was added last. More of it at the same
// weight is progress even when the session fell short of its aims.
function tripleActive(session: Maybe<SessionRead>): number {
  const rows = session?.target?.rowReps
  const reps = session?.reps ?? []
  if (!Array.isArray(rows) || !rows.length) return session?.low || 0
  // Sets cut for time (cut-sets.ts) are not there to be the weakest.
  const asked = rows.slice(0, rows.length - (session?.cut ?? 0))
  if (rows.every(r => r === rows[0])) return asked.length ? Math.min(...asked.map((_, k) => reps[k] || 0)) : 0
  return reps[rows.length - 1] || 0
}
const sameRows = (a: Maybe<SessionRead>, b: Maybe<SessionRead>): boolean =>
  JSON.stringify(a?.target?.rowReps ?? null) === JSON.stringify(b?.target?.rowReps ?? null)

// What one step of the cycle looks at: the range, the set counts and the aims of the last session.
interface Cycle {
  top: number
  bottom: number
  setsMin: number
  setsMax: number
  rows: number[]
}

const answer = (
  lift: TrainedLift,
  kind: PrescriptionKind,
  weight: number,
  rowReps: number[],
  why: Why
): Prescription => ({ policy: lift.policy, kind, weight, reps: rowReps[0], sets: rowReps.length, rowReps, why })

// Back to the start of a cycle at a lighter load. Epley picks it: the estimated max from
// the stalled session's top aim, less the deload factor, at the bottom of the range, on
// the weight grid and below what was lifted. An assistance machine takes more help instead.
function deloadWeight(lift: TrainedLift, { rows, bottom }: Cycle): number {
  const { cfg, w, inc, assisted } = lift
  if (assisted) return easier(lift)
  const perSide = isPerSide(cfg)
  const target1RM = deloadTarget1RM(w, Math.max(...rows), deloadFactorOf(cfg), perSide)
  if (target1RM == null) return easier(lift)
  const ideal = target1RM / (1 + (perSide ? bottom / 2 : bottom) / 30)
  const grid = positiveGridAround(ideal, inc, w, true)
  if (!grid.length) return easier(lift)
  return grid.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a))
}

function newCycle(lift: TrainedLift, cycle: Cycle): Prescription {
  const { stalls, unit, assisted } = lift
  const { setsMin, bottom } = cycle
  const weight = deloadWeight(lift, cycle)
  return answer(lift, 'deload', weight, Array<number>(setsMin).fill(bottom), [
    assisted
      ? 'Stuck for {0} sessions. Back to {1} {2} of help, start again at {3} sets of {4}.'
      : 'Stuck for {0} sessions. Deload to {1} {2} and start again at {3} sets of {4}.',
    stalls,
    weight,
    unit,
    setsMin,
    bottom
  ])
}

// Every aim met: climb the base sets together, then the added set alone, then add a set, then weight.
function climb(lift: TrainedLift, { top, bottom, setsMin, setsMax, rows }: Cycle): Prescription {
  const { cfg, last, w, unit, assisted } = lift
  const more = (reps: number): number => Math.min(top, Math.max(bottom, reps + repStep(cfg)))
  // Read on from what was lifted, capped at the top, so reps beyond the aim count.
  const got = rows.map((r, k) => Math.min(top, Math.max(r, last.reps?.[k] || 0)))
  const n = got.length
  const baseLow = Math.min(...got.slice(0, Math.min(n, setsMin)))
  if (n <= setsMin && baseLow < top) {
    const aim = more(baseLow)
    return answer(lift, 'hold', w, Array<number>(Math.max(n, setsMin)).fill(aim), [
      'Same weight, aim for {0} reps in every set.',
      aim
    ])
  }
  const active = got[n - 1] ?? 0
  if (n > setsMin && active < top) {
    const aim = more(active)
    return answer(
      lift,
      'hold',
      w,
      [...got.slice(0, n - 1).map(() => top), aim],
      ['Same weight, aim for {0} reps on the last set.', aim]
    )
  }
  if (n < setsMax)
    return answer(
      lift,
      'up',
      w,
      [...got.map(() => top), bottom],
      ['{0} reps in every set! Add a set at {1} reps.', top, bottom]
    )
  const held = heldForEffort(lift, { reps: rows[0], sets: rows.length, rowReps: rows })
  if (held) return held
  return answer(lift, 'up', raise(lift).weight, Array<number>(setsMin).fill(bottom), [
    assisted
      ? 'Top of the range on all {0} sets. {1} {2} less help, back to {3} sets of {4}.'
      : 'Top of the range on all {0} sets. {1} {2} more, back to {3} sets of {4}.',
    n,
    lift.inc,
    unit,
    setsMin,
    bottom
  ])
}

export const triple: ProgressionRule = {
  id: 'triple',
  name: 'Triple progression',
  description:
    'Reps climb to the top of the range, then a set is added, up to your most sets. All of them at the top and the weight goes up, back to your first sets and reps.',
  modes: ['reps'],
  deloadAfter: 3,
  climbsRange: true,
  needsLoad: true,
  deloadPercent: true,
  setting: 'setsMax',
  // Room for two more sets, the usual 3 to 5.
  opensWith: cfg =>
    (cfg.setsMax ?? 0) > 0
      ? cfg
      : { ...cfg, setsMax: Math.min(MAX_TRIPLE_SETS, Math.max(1, Math.round(cfg.sets ?? 1) || 1) + 2) },
  // A cycle starts at the base sets and the bottom of the range; the weight is still the plan's.
  first({ cfg }) {
    const { setsMin } = tripleSetsOf(cfg)
    const reps = repRangeOf(cfg).repsMin
    return { reps, sets: setsMin, rowReps: Array<number>(setsMin).fill(reps) }
  },
  // The base sets: sets added under the old plan say nothing about the new set range.
  restart({ cfg, last }, from) {
    const { setsMin } = tripleSetsOf(cfg)
    const reps = restartReps(cfg, last, from)
    return { ...from.held, reps, sets: setsMin, rowReps: Array<number>(setsMin).fill(reps) }
  },
  again({ cfg, last }) {
    const { setsMin, setsMax } = tripleSetsOf(cfg)
    const rowReps = tripleRowsOf(last, setsMin, setsMax, repRangeOf(cfg))
    return { reps: rowReps[0], sets: rowReps.length, rowReps }
  },
  // It asks for less than the top as well, one set at a time once sets are being added, so more of
  // the number it is moving (tripleActive) is progress, against the sessions that asked for the same
  // thing at this weight.
  progressed(sessions, i) {
    const cur = sessions[i]
    const run = runBefore(sessions, i, tripleActive, s => sameRows(s, cur))
    return run.length > 0 && tripleActive(cur) > Math.max(...run)
  },
  next(lift) {
    const { cfg, last, w, stalls, deloadAt } = lift
    const range = repRangeOf(cfg)
    const { setsMin, setsMax } = tripleSetsOf(cfg)
    const rows = tripleRowsOf(last, setsMin, setsMax, range)
    const cycle: Cycle = { top: range.reps, bottom: range.repsMin, setsMin, setsMax, rows }
    if (stalls >= deloadAt) return newCycle(lift, cycle)
    if (last.ok) return climb(lift, cycle)
    // Short of the aims: the same sets and reps again. Unlike double progression nothing is cut,
    // and an added set is not taken away; more reps than before still counts (`progressed`).
    return answer(
      lift,
      'hold',
      w,
      rows,
      stalls === 0
        ? ['Short of the target, but more reps than before. Same sets and reps again.']
        : ['Missed reps last time. Same sets and reps again ({0} of {1} to go).', deloadAt - stalls, deloadAt]
    )
  }
}
