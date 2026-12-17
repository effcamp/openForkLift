// The weights, reps and seconds a progression rule can step to: the load grid, the estimated max and
// the weight a deload lands on. Shared by every rule (rules/), and by the steppers on screen.

import { defaultIncrement } from '../exercises.ts'
import { normalizeRepRange } from '../rep-range.ts'
import { ownedAround } from '../dumbbells.ts'
import type { Maybe } from './types.ts'

// The Epley target is a soft objective mapped onto the exercise's real load grid. Keep the
// default out of saved configs so plans written before this policy stays byte-for-byte compatible.
export const DELOAD_FACTOR = 0.9
export const DELOAD_FACTOR_MIN = 0.5
export const DELOAD_FACTOR_MAX = 0.95

export function isValidDeloadFactor(value: unknown): boolean {
  const factor = Number(value)
  return Number.isFinite(factor) && factor >= DELOAD_FACTOR_MIN && factor <= DELOAD_FACTOR_MAX
}
export function deloadFactorOf(cfg: Maybe<{ deloadFactor?: unknown }>): number {
  return isValidDeloadFactor(cfg?.deloadFactor) ? Number(cfg?.deloadFactor) : DELOAD_FACTOR
}

// Epley uses the reps performed by one side for unilateral work. Callers pass the stored total
// reps and this helper makes the split explicit rather than allowing a total to inflate the 1RM.
export function epley1RM(weight: unknown, reps: unknown): number | null {
  const w = Number(weight)
  const r = Number(reps)
  if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r < 1) return null
  const result = w * (1 + r / 30)
  return Number.isFinite(result) && result > 0 ? round1(result) : null
}
export function deloadTarget1RM(
  weight: unknown,
  reps: unknown,
  factor: unknown = DELOAD_FACTOR,
  perSide: boolean = false
): number | null {
  const base = epley1RM(weight, perSide ? Number(reps) / 2 : reps)
  const f = isValidDeloadFactor(factor) ? Number(factor) : DELOAD_FACTOR
  return base == null ? null : round1(base * f)
}

// Resolve the load step for reps-mode weight controls and progression. Timed exercises use
// `inc` for seconds, so their optional weight column must not call this helper.
export function weightIncrement(cfg: Maybe<{ id?: string; inc?: unknown }>, unit?: string | null): number {
  return cfg && Number(cfg.inc) > 0 ? Number(cfg.inc) : defaultIncrement(cfg?.id ?? '', unit)
}
export const DEFAULT_SEC_INCREMENT = 5
export const round1 = (v: number): number => Math.round(v * 10) / 10
// The places a step needs: one at least, three at most. A 0.25 kg step lands on .25 and .75,
// which one place stored as .3 and .8; a 0.1 step multiplied out leaves float dust
// (52.300000000000004) that this rounds away.
export const stepPlaces = (step: unknown): number => {
  const s = String(Number(step) || 0)
  const i = s.indexOf('.')
  return i < 0 || /e/i.test(s) ? 1 : Math.min(3, Math.max(1, s.length - i - 1))
}
export const roundToStep = (v: number, step: unknown): number => {
  const p = 10 ** stepPlaces(step)
  return Math.round(v * p) / p + 0
}
// Snap to a loadable multiple of the step. Manual weight controls use this same normalization
// so fractional increments produce the same number as automatic progression.
export function snapWeight(v: number, step: number): number {
  if (!(step > 0)) return round1(v)
  return roundToStep(Math.round(v / step) * step, step)
}
// A tap moves by one step. Snapping to the grid keeps the number identical to what progression
// would prescribe (61.3 → 62.5 with a 1.25 step, not 62.55) — but only when the current value
// already sits on that grid; from 62.5 with a 5 kg step a tap gives 67.5, not 70.
// Add `step` to a weight the way a stepper tap does: from a weight that sits on the increment's
// grid the sum is snapped to it, from one off the grid the step is simply added. Progression
// uses the same rule (issue #175): a sled logged as 397 lb — its own weight plus plates — with
// a 10 lb step goes to 407, not to the grid's 410.
export function addStep(w: unknown, step: number, inc: number): number {
  const v = Number(w) || 0
  // "On the grid" within a tenth (61.3 is 61.25 as one place stored it), or within a quarter of a
  // step finer than 0.4: with a 0.1 step everything is within a tenth of the grid.
  const onGrid = inc > 0 && Math.abs(v - Math.round(v / inc) * inc) <= Math.min(0.1, inc / 4) + 1e-9
  const next = v + step
  return Math.max(0, onGrid ? snapWeight(next, inc) : roundToStep(next, Math.abs(step) || inc))
}
export function stepWeight(value: unknown, step: number, direction: number): number {
  const v = Number(value) || 0
  return addStep(v, direction * step, step)
}
// Back off by a factor, landing on something you can actually load. This remains the old policy
// used by Greyskull and timed progression; linear/double loaded reps use the Epley selector below.
export function deloadTo(cur: number, step: number, factor: number = DELOAD_FACTOR): number {
  let next = snapWeight(cur * factor, step)
  if (next >= cur) next = snapWeight(cur - step, step)
  return Math.max(step, next)
}

export const positiveGridAround = (ideal: number, step: number, maxWeight: number, strictLower: boolean): number[] => {
  if (!(ideal > 0) || !(step > 0) || !(maxWeight > 0)) return []
  const low = Math.floor(ideal / step) * step
  const high = Math.ceil(ideal / step) * step
  const values = [...new Set([low, high].map(v => snapWeight(v, step)))]
  return values
    .filter(v => v > 0 && v <= maxWeight + 1e-9 && (!strictLower || v < maxWeight - 1e-9))
    .sort((a, b) => a - b)
}

/**
 * Pick a bounded load/reps pair for an Epley target. The search is deliberately lexicographic:
 * hard constraints first, then closest estimated 1RM, fewer rep changes, and greater load. That
 * makes a grid tie predictable without hiding a product decision in arbitrary score weights.
 */
// `owned`, when given, is the sorted list of weights the lifter can load (a dumbbell inventory,
// dumbbells.ts): candidates come from it instead of from the step's grid.
interface DeloadCandidate {
  weight: number
  reps: number
  epley: number
  error: number
  repChange: number
  fallback: boolean
}
export interface DeloadPick extends DeloadCandidate {
  target1RM: number
  factor: number
  upper: number
  bottom: number
}
export function selectDeloadCandidate({
  currentWeight,
  targetWeight,
  targetReps,
  step,
  factor = DELOAD_FACTOR,
  reps,
  repsMin,
  perSide = false,
  owned = null
}: {
  currentWeight: unknown
  targetWeight: unknown
  targetReps: unknown
  step: number
  factor?: unknown
  reps?: unknown
  repsMin?: unknown
  perSide?: boolean
  owned?: readonly number[] | null
}): DeloadPick | null {
  const current = Number(currentWeight)
  const baseWeight = Number(targetWeight)
  const baseReps = Number(targetReps)
  const stride = perSide ? 2 : 1
  const upper = Math.max(stride, Math.ceil(baseReps / stride) * stride)
  const range = repsMin == null ? null : normalizeRepRange(reps, repsMin, stride)
  const top = range ? Math.min(range.reps, Math.max(range.repsMin, upper)) : upper
  const bottom = range ? range.repsMin : top
  const repValues: number[] = []
  for (let r = top; r >= bottom; r -= stride) repValues.push(r)
  const target1RM = deloadTarget1RM(baseWeight, upper, factor, perSide)
  if (!(current > 0) || target1RM == null || !repValues.length || !(step > 0)) return null

  const candidates: DeloadCandidate[] = []
  repValues.forEach(candidateReps => {
    const ideal = target1RM / (1 + (perSide ? candidateReps / 2 : candidateReps) / 30)
    const allowCurrent = repsMin != null && candidateReps < upper
    const grid = owned
      ? ownedAround(ideal, owned, current, !allowCurrent)
      : positiveGridAround(ideal, step, current, !allowCurrent)
    if (allowCurrent && !grid.includes(current)) grid.push(current)
    grid.forEach(candidateWeight => {
      const epley = epley1RM(candidateWeight, perSide ? candidateReps / 2 : candidateReps) ?? 0
      candidates.push({
        weight: candidateWeight,
        reps: candidateReps,
        epley,
        error: Math.abs(epley - target1RM),
        repChange: Math.abs(candidateReps - upper),
        fallback: false
      })
    })
  })

  // A tiny or below-step lift may have no positive lower grid point. Holding the actual attempted
  // load is safer than rounding it up to one step; it is an explicit, deterministic fallback.
  if (!candidates.length) {
    repValues.forEach(candidateReps => {
      const epley = epley1RM(current, perSide ? candidateReps / 2 : candidateReps) ?? 0
      candidates.push({
        weight: current,
        reps: candidateReps,
        epley,
        error: Math.abs(epley - target1RM),
        repChange: Math.abs(candidateReps - upper),
        fallback: true
      })
    })
  }
  candidates.sort((a, b) => a.error - b.error || a.repChange - b.repChange || b.weight - a.weight || b.reps - a.reps)
  const best = candidates[0]
  if (!best) return null
  return { ...best, target1RM, factor: deloadFactorOf({ deloadFactor: factor }), upper, bottom }
}
