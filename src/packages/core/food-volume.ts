// What a volume of a food weighs. A label often says one of the two ("1/2 cup (125 ml)" on a can in
// grams), and grams and millilitres only convert once somebody has said the other: "1/2 cup is 87 g".
// The app and the server both go by this file, so a cup is the same on the phone and in the diary.
import { VOLUME_UNITS } from './water.ts'

export type VolumeUnit = keyof typeof VOLUME_UNITS

/** One person's answer for one food: this much of it weighs so many grams. */
export interface VolumeWeight {
  amount: number
  unit: VolumeUnit
  grams: number
}

export const isVolumeUnit = (unit: string): unit is VolumeUnit => Object.hasOwn(VOLUME_UNITS, unit)

/** Popped corn is about 0.03 g per ml and honey 1.4; past these a number was mistyped. */
const LIGHTEST = 0.02
const HEAVIEST = 3

/** Grams per ml by this answer; null when nothing edible weighs that. */
export function densityOf({ amount, unit, grams }: VolumeWeight): number | null {
  if (!(amount > 0) || !(grams > 0) || !isVolumeUnit(unit)) return null
  const density = grams / (amount * VOLUME_UNITS[unit])
  return density >= LIGHTEST && density <= HEAVIEST ? density : null
}

/**
 * The food as this person measures it: their answer goes before what the catalogue says. A food with
 * values per serving only has nothing to convert to, and stays as it is.
 */
export function weighed<F extends { basisUnit: string; density?: number | null | undefined }>(
  food: F,
  said: VolumeWeight | null | undefined
): F {
  const density = said && food.basisUnit !== 'serving' ? densityOf(said) : null
  return density ? { ...food, density } : food
}
