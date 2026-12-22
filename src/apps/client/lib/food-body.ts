// The body numbers the food screens take from the gym's own profile (root docs/design/SYNC.md): the
// latest weigh-in, in kg for the maths and in the profile's unit for the screen.
import { bodyweightAt, type BwEntry } from '@forklift/core/bodyweight'
import type { CheckInSettings, Goal } from '@forklift/contract/food/types'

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

/** A weight as it reads in another unit; in its own it stays as typed. */
export const inUnit = (v: number, from: WeightUnit, to: WeightUnit): number =>
  from === to ? v : kgToUnit(unitToKg(v, from), to)

/** Whether a goal weight lies the way the goal goes: the check-in holds the weight once it is reached. */
export const goalFits = (goal: Goal | null, weight: number, target: number): boolean =>
  goal === 'gain' ? target > weight : goal === 'lose' ? target < weight : true

/**
 * What a new goal changes in the check-in's settings: a pace of its own that goes the other way or
 * holds is dropped, since the check-in would follow it instead of the goal.
 */
export function checkInFor(goal: Goal | null, set: CheckInSettings | undefined): { checkIn?: CheckInSettings } {
  const own = set?.pctPerWeek ?? set?.kgPerWeek
  const against = own !== undefined && (goal === 'gain' ? own <= 0 : goal === 'lose' && own >= 0)
  return against ? { checkIn: { ...set, kgPerWeek: undefined, pctPerWeek: undefined } } : {}
}

/** The body weight now, in kg: the weigh-ins of the last 60 days (core/bodyweight.ts), else null. */
export function latestWeightKg(S: unknown, now = Date.now()): number | null {
  const log = (S as { bodyweight?: BwEntry[] } | null)?.bodyweight
  const w = bodyweightAt(log, now, 60)
  return w ? Math.round(unitToKg(w, weightUnitOf(S)) * 10) / 10 : null
}
