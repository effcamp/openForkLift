// "How your numbers are calculated" (root docs/WAVE3.md step 3, area 7), ported from nutrition's
// how page: every formula behind the targets, filled in with this person's own values. The same
// rules as the first targets (lib/food-targets.ts suggestTargets) and the check-in on the server,
// spelled out term by term so the screen can show the sum. Pure, with tests beside them.
import type { Everyday, FoodProfile, Goal, Sex } from '@forklift/contract/food/types'

const EVERYDAY_FACTOR: Record<Everyday, number> = { sitting: 1.25, mixed: 1.4, active: 1.6 }
export const PROTEIN_PER_KG: Record<Goal, number> = { lose: 2.0, maintain: 1.6, gain: 1.8, recomp: 2.0 }
/** kcal in a kg of body weight, roughly (Hall 2008) */
export const KCAL_PER_KG = 7700

/**
 * The body the formulas use: the setup's answers, with the gym's own sex, birth year and height
 * winning over the copies the setup saved (as the check-in does on the server). Null without setup.
 */
export function bodyProfile(
  p: FoodProfile | null | undefined,
  gym: { sex?: unknown; birthYear?: unknown; heightCm?: unknown } | null
): FoodProfile | null {
  if (!p) return null
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
  const sex = gym?.sex === 'male' || gym?.sex === 'female' ? gym.sex : null
  return {
    ...p,
    ...(sex ? { sex, calcAs: undefined } : {}),
    birthYear: num(gym?.birthYear) ?? p.birthYear,
    heightCm: num(gym?.heightCm) ?? p.heightCm
  }
}

/** The last term of Mifflin-St Jeor: +5 for a man's body, -161 for a woman's, the average for neither. */
export function sexTerm(sex: Sex, calcAs?: 'male' | 'female'): number {
  const s = sex === 'other' && calcAs ? calcAs : sex
  return s === 'male' ? 5 : s === 'female' ? -161 : -78
}

/** Age as the formulas use it: 14 to 100. */
export const ageIn = (birthYear: number, year: number): number => Math.min(100, Math.max(14, year - birthYear))

/** Resting energy, kcal a day: 10 × kg + 6.25 × cm - 5 × age + the sex term. */
export function restingKcal(
  p: Pick<FoodProfile, 'sex' | 'calcAs' | 'birthYear' | 'heightCm'>,
  kg: number,
  year: number
): number {
  return Math.round(10 * kg + 6.25 * p.heightCm - 5 * ageIn(p.birthYear, year) + sexTerm(p.sex, p.calcAs))
}

/** The activity factor: everyday movement plus 0.05 for each training day a week, at most 2.1. */
export function activityFactor(everyday: Everyday, trainingDays: number): number {
  return Math.min(2.1, EVERYDAY_FACTOR[everyday] + 0.05 * Math.min(7, Math.max(0, trainingDays)))
}

/** What a pace in kg a week means a day: kg × 7700 ÷ 7, signed (negative = less food). */
export const paceKcalPerDay = (kgPerWeek: number): number => Math.round((kgPerWeek * KCAL_PER_KG) / 7)

/** Protein from grams per kg of body weight, to the nearest 5 g (as the targets round it). */
export const proteinGrams = (perKg: number, kg: number): number => Math.round((perKg * kg) / 5) * 5

/** Carbs take what is left: (energy - protein × 4 - fat × 9) ÷ 4, never below 0. */
export const carbsLeft = (energy: number, protein: number, fat: number): number =>
  Math.max(0, Math.round((energy - protein * 4 - fat * 9) / 4))
