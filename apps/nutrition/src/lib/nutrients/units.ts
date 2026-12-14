// Unit handling. Amounts of food are resolved to grams or millilitres (the two basis
// units); everything else is a conversion onto those. g <-> ml is only possible with a
// known density, and the engine refuses rather than guessing 1 g/ml.

export type BasisUnit = 'g' | 'ml' | 'serving'

export const MASS_UNITS = { g: 1, kg: 1000, mg: 0.001, oz: 28.349523125, lb: 453.59237 } as const
export const VOLUME_UNITS = {
  ml: 1,
  l: 1000,
  cl: 10,
  dl: 100,
  fl_oz: 29.5735295625,
  cup: 236.5882365,
  tbsp: 14.78676478125,
  tsp: 4.92892159375
} as const

export type MassUnit = keyof typeof MASS_UNITS
export type VolumeUnit = keyof typeof VOLUME_UNITS

export function isMassUnit(u: string): u is MassUnit {
  return u in MASS_UNITS
}
export function isVolumeUnit(u: string): u is VolumeUnit {
  return u in VOLUME_UNITS
}

export class ConversionError extends Error {
  constructor(
    message: string,
    public readonly code: 'needs_density' | 'unknown_unit' | 'no_serving' | 'invalid_amount' | 'serving_basis'
  ) {
    super(message)
    this.name = 'ConversionError'
  }
}

export const KJ_PER_KCAL = 4.184
export const kcalToKj = (kcal: number) => kcal * KJ_PER_KCAL
export const kjToKcal = (kj: number) => kj / KJ_PER_KCAL

export const SODIUM_TO_SALT = 2.5
export const kgToLb = (kg: number) => kg / 0.45359237
export const lbToKg = (lb: number) => lb * 0.45359237

/** Convert between canonical nutrient units (mass only). */
export function convertNutrientMass(value: number, from: 'g' | 'mg' | 'µg', to: 'g' | 'mg' | 'µg'): number {
  // powers of ten instead of 1e-3 / 1e-6 multipliers, which are not exact in binary
  const exp = { g: 0, mg: -3, µg: -6 }
  const d = exp[from] - exp[to]
  return d >= 0 ? value * 10 ** d : value / 10 ** -d
}

/** Parse provider unit spellings ("mcg", "ug", "IU" is rejected) into a canonical mass unit. */
export function parseNutrientUnit(raw: string): 'g' | 'mg' | 'µg' | 'kcal' | 'kj' | null {
  const u = raw
    .trim()
    .toLowerCase()
    .replace(/\(s\)$/, '')
  if (u === 'g' || u === 'gram' || u === 'grams') return 'g'
  if (u === 'mg' || u === 'milligram') return 'mg'
  if (u === 'µg' || u === 'μg' || u === 'mcg' || u === 'ug' || u === 'microgram') return 'µg'
  if (u === 'kcal' || u === 'calories' || u === 'calorie' || u === 'cal') return 'kcal'
  if (u === 'kj') return 'kj'
  return null
}
