// The nutrient registry: one canonical code and one canonical unit per nutrient.
//
// Every value stored anywhere in openNutrition (catalogue records, diary snapshots,
// supplement ingredients) uses these codes and these units. Providers are mapped onto
// them at import time; the UI converts for display only.
//
// A nutrient that is absent from a NutrientMap is UNKNOWN. A nutrient that is present
// with the value 0 was MEASURED (or declared) as zero. Nothing in the engine ever
// turns an absent value into 0.

export type CanonicalUnit = 'kcal' | 'g' | 'mg' | 'µg'

export type NutrientGroup = 'energy' | 'macro' | 'fat' | 'carb' | 'mineral' | 'vitamin' | 'other'

export interface NutrientDef {
  code: string
  unit: CanonicalUnit
  group: NutrientGroup
  /** i18n key for the label, under `nutrient.` */
  label: string
  /** Shown in the main dashboard / product cards when present. */
  core?: boolean
}

const defs = [
  { code: 'energy', unit: 'kcal', group: 'energy', label: 'energy', core: true },
  { code: 'protein', unit: 'g', group: 'macro', label: 'protein', core: true },
  { code: 'carbohydrate', unit: 'g', group: 'macro', label: 'carbohydrate', core: true },
  { code: 'fat', unit: 'g', group: 'macro', label: 'fat', core: true },
  { code: 'fibre', unit: 'g', group: 'carb', label: 'fibre', core: true },
  { code: 'sugars', unit: 'g', group: 'carb', label: 'sugars', core: true },
  { code: 'starch', unit: 'g', group: 'carb', label: 'starch' },
  { code: 'saturated_fat', unit: 'g', group: 'fat', label: 'saturated_fat', core: true },
  { code: 'monounsaturated_fat', unit: 'g', group: 'fat', label: 'monounsaturated_fat' },
  { code: 'polyunsaturated_fat', unit: 'g', group: 'fat', label: 'polyunsaturated_fat' },
  { code: 'trans_fat', unit: 'g', group: 'fat', label: 'trans_fat' },
  { code: 'omega3_ala', unit: 'g', group: 'fat', label: 'omega3_ala' },
  { code: 'omega3_epa', unit: 'mg', group: 'fat', label: 'omega3_epa' },
  { code: 'omega3_dha', unit: 'mg', group: 'fat', label: 'omega3_dha' },
  { code: 'cholesterol', unit: 'mg', group: 'fat', label: 'cholesterol' },
  { code: 'sodium', unit: 'mg', group: 'mineral', label: 'sodium', core: true },
  { code: 'potassium', unit: 'mg', group: 'mineral', label: 'potassium' },
  { code: 'calcium', unit: 'mg', group: 'mineral', label: 'calcium' },
  { code: 'magnesium', unit: 'mg', group: 'mineral', label: 'magnesium' },
  { code: 'phosphorus', unit: 'mg', group: 'mineral', label: 'phosphorus' },
  { code: 'iron', unit: 'mg', group: 'mineral', label: 'iron' },
  { code: 'zinc', unit: 'mg', group: 'mineral', label: 'zinc' },
  { code: 'copper', unit: 'mg', group: 'mineral', label: 'copper' },
  { code: 'manganese', unit: 'mg', group: 'mineral', label: 'manganese' },
  { code: 'selenium', unit: 'µg', group: 'mineral', label: 'selenium' },
  { code: 'iodine', unit: 'µg', group: 'mineral', label: 'iodine' },
  { code: 'vitamin_a', unit: 'µg', group: 'vitamin', label: 'vitamin_a' },
  { code: 'vitamin_b1', unit: 'mg', group: 'vitamin', label: 'vitamin_b1' },
  { code: 'vitamin_b2', unit: 'mg', group: 'vitamin', label: 'vitamin_b2' },
  { code: 'vitamin_b3', unit: 'mg', group: 'vitamin', label: 'vitamin_b3' },
  { code: 'vitamin_b5', unit: 'mg', group: 'vitamin', label: 'vitamin_b5' },
  { code: 'vitamin_b6', unit: 'mg', group: 'vitamin', label: 'vitamin_b6' },
  { code: 'vitamin_b7', unit: 'µg', group: 'vitamin', label: 'vitamin_b7' },
  { code: 'vitamin_b9', unit: 'µg', group: 'vitamin', label: 'vitamin_b9' },
  { code: 'vitamin_b12', unit: 'µg', group: 'vitamin', label: 'vitamin_b12' },
  { code: 'vitamin_c', unit: 'mg', group: 'vitamin', label: 'vitamin_c' },
  { code: 'vitamin_d', unit: 'µg', group: 'vitamin', label: 'vitamin_d' },
  { code: 'vitamin_e', unit: 'mg', group: 'vitamin', label: 'vitamin_e' },
  { code: 'vitamin_k', unit: 'µg', group: 'vitamin', label: 'vitamin_k' },
  { code: 'water', unit: 'g', group: 'other', label: 'water' },
  { code: 'alcohol', unit: 'g', group: 'other', label: 'alcohol' },
  { code: 'caffeine', unit: 'mg', group: 'other', label: 'caffeine' },
  { code: 'creatine', unit: 'g', group: 'other', label: 'creatine' },
] as const satisfies readonly NutrientDef[]

export type NutrientCode = (typeof defs)[number]['code']

export const NUTRIENTS: readonly NutrientDef[] = defs
export const NUTRIENT_CODES = defs.map((d) => d.code) as NutrientCode[]
export const NUTRIENT_BY_CODE = Object.fromEntries(defs.map((d) => [d.code, d])) as Record<NutrientCode, NutrientDef>

/** Values per basis amount, canonical units. Absent key = unknown. */
export type NutrientMap = Partial<Record<NutrientCode, number>>

/**
 * Per-nutrient quality marks.
 *  - trace:      source says "traces" / below detection; stored as 0 but not a measured zero
 *  - estimated:  source marks the value as an estimate
 *  - derived:    computed by openNutrition from another value (e.g. sodium from salt, kcal from kJ)
 *  - calculated: computed from a recipe or a chemical form
 *  - partial:    a sum where at least one contributor did not know the value (a lower bound)
 */
export type NutrientFlag = 'trace' | 'estimated' | 'derived' | 'calculated' | 'partial'
export type NutrientFlags = Partial<Record<NutrientCode, NutrientFlag>>

export const CORE_CODES = defs.filter((d) => 'core' in d && d.core).map((d) => d.code) as NutrientCode[]

export function isNutrientCode(code: string): code is NutrientCode {
  return code in NUTRIENT_BY_CODE
}

/** Drop non-finite and negative values and unknown codes. Keeps measured zeros. */
export function cleanNutrients(input: Record<string, unknown>): NutrientMap {
  const out: NutrientMap = {}
  for (const [k, v] of Object.entries(input)) {
    if (!isNutrientCode(k)) continue
    const n = typeof v === 'string' ? Number(v) : v
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[k] = n
  }
  return out
}

/** Share of the core nutrients a record knows, 0..1. Used as a completeness indicator. */
export function completeness(n: NutrientMap): number {
  const known = CORE_CODES.filter((c) => n[c] !== undefined).length
  return Math.round((known / CORE_CODES.length) * 100) / 100
}
