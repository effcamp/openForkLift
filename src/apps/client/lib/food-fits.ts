// What fits now and this week so far, ported from nutrition's
// lib/client/suggest.ts and lib/weekBalance.ts. Pure, with tests beside them; the screen is
// views/Food.tsx.
import { basisOf, nutrientsFor } from './food-amount.ts'
import { shiftDay } from './food-day.ts'
import type { Food } from '@forklift/contract/food/types'

// ------------------------------------------------------------------ what fits now --
// From the foods someone really eats (their recent list, at the portion they logged last), the
// few that fit what is left of today. Protein first when a lot of it is missing (people who train
// usually run short of protein, not of calories), otherwise whatever lands closest to the energy left.

export interface Candidate {
  id: string
  name: string
  /** nutrients of the usual portion */
  energy?: number
  protein?: number
}

export interface Remaining {
  energy?: number
  protein?: number
}

export interface Fit<C extends Candidate> {
  food: C
  /** share of the protein gap this portion closes, 0..1 */
  proteinShare: number | null
  /** share of the energy left it uses, 0..1 */
  energyShare: number | null
}

/** Protein counts as "a lot missing" from this many grams on. */
export const PROTEIN_GAP = 15
/** The least a pick closes of a protein gap: coffee's 1 g of 128 g is no help. */
const WORTH_IT = 0.1

export function whatFits<C extends Candidate>(cands: C[], left: Remaining, n = 3): Fit<C>[] {
  const energyLeft = left.energy !== undefined ? left.energy : null
  const proteinLeft = left.protein !== undefined ? left.protein : null
  if (energyLeft !== null && energyLeft < 80) return [] // the day is basically done
  const proteinFirst = proteinLeft !== null && proteinLeft >= PROTEIN_GAP
  const fits = cands.filter(
    c =>
      c.energy !== undefined &&
      c.energy > 0 &&
      (energyLeft === null || c.energy <= energyLeft * 1.05) &&
      (!proteinFirst || (c.protein ?? 0) >= proteinLeft * WORTH_IT)
  )
  const score = (c: C) => {
    const e = c.energy!
    const p = c.protein ?? 0
    // protein per kcal, plus a bonus for actually closing a good part of the gap
    if (proteinFirst) return (p / e) * 100 + Math.min(1, p / proteinLeft!) * 2
    // closest to using up what is left (or half of it, without a target), slightly favouring protein
    const want = energyLeft ?? 400
    return -Math.abs(e - want * 0.6) / want + (p / e) * 5
  }
  const seen = new Set<string>()
  return fits
    .filter(c => (seen.has(c.name) ? false : (seen.add(c.name), true)))
    .map(c => ({ c, s: score(c) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map(({ c }) => ({
      food: c,
      proteinShare:
        proteinLeft && proteinLeft > 0 && c.protein !== undefined ? Math.min(1, c.protein / proteinLeft) : null,
      energyShare: energyLeft && energyLeft > 0 ? Math.min(1, c.energy! / energyLeft) : null
    }))
}

/** What is left of the day's energy and protein targets; a target that is not set stays unknown. */
export function remaining(
  eaten: { energy?: number; protein?: number },
  targets: { energy?: number; protein?: number } | null
): Remaining {
  return {
    energy: targets?.energy !== undefined ? targets.energy - (eaten.energy ?? 0) : undefined,
    protein: targets?.protein !== undefined ? targets.protein - (eaten.protein ?? 0) : undefined
  }
}

/** Recent foods as candidates, at the portion logged last time; one without a last portion is left out. */
export function candidatesOf(foods: Food[]): (Candidate & { food: Food })[] {
  return foods.flatMap(f => {
    if (!f.last) return []
    const n = nutrientsFor(basisOf(f), f.last.amount, f.last.unit)
    if (!n) return []
    return [{ id: f.id, name: f.name, energy: n.energy, protein: n.protein, food: f }]
  })
}

// --------------------------------------------------------------- this week so far --
// The week so far against the target, Monday to yesterday: "640 kcal under" means room for a bigger
// Saturday without losing the week. Only fully logged days count, and at least two of them.

export interface BalanceDay {
  date: string
  logged: boolean
  incomplete: boolean
  energy?: number
  target?: number | null
}

/** Monday of the week `iso` is in (weeks start on Monday). */
export function mondayOf(iso: string): string {
  const back = (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7
  return shiftDay(iso, -back)
}

export function weekSoFar(days: BalanceDay[], today: string): { kcal: number; days: number } | null {
  const from = mondayOf(today)
  const done = days.filter(
    d =>
      d.date >= from &&
      d.date < today &&
      d.logged &&
      !d.incomplete &&
      d.target &&
      d.energy !== undefined &&
      d.energy >= 800
  )
  if (done.length < 2) return null
  return { kcal: Math.round(done.reduce((a, d) => a + (d.energy! - d.target!), 0)), days: done.length }
}

/** Within this many kcal of the target the week counts as on target. */
export const ON_TARGET_KCAL = 100
