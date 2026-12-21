// The body numbers the food screens take from the gym's own profile (root docs/design/SYNC.md): the
// latest weigh-in, in kg for the maths and in the profile's unit for the screen.
import { bodyweightAt, type BwEntry } from '@forklift/core/bodyweight'

export const LB_PER_KG = 2.2046226218

export type WeightUnit = 'kg' | 'lb'
export const weightUnitOf = (S: unknown): WeightUnit => ((S as { unit?: unknown } | null)?.unit === 'lb' ? 'lb' : 'kg')

export const kgToUnit = (kg: number, unit: WeightUnit): number =>
  Math.round((unit === 'lb' ? kg * LB_PER_KG : kg) * 10) / 10
/**
 * A pace in kg a week as it reads: "0.25 kg", to a hundredth, since the choices are a quarter apart
 * and a tenth would call 0.25 "0.3".
 */
export const perWeekText = (kg: number, unit: WeightUnit): string =>
  `${Math.round((unit === 'lb' ? kg * LB_PER_KG : kg) * 100) / 100} ${unit}`
export const unitToKg = (v: number, unit: WeightUnit): number => (unit === 'lb' ? v / LB_PER_KG : v)

/** The body weight now, in kg: the weigh-ins of the last 60 days (core/bodyweight.ts), else null. */
export function latestWeightKg(S: unknown, now = Date.now()): number | null {
  const log = (S as { bodyweight?: BwEntry[] } | null)?.bodyweight
  const w = bodyweightAt(log, now, 60)
  return w ? Math.round(unitToKg(w, weightUnitOf(S)) * 10) / 10 : null
}
