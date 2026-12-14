// Daily reference values for healthy people from 14 years on: Dietary Reference Intakes (US National Academies, as
// published by the NIH Office of Dietary Supplements). RDA where there is one, else the Adequate
// Intake; upper limits (UL) where they apply to food and supplements together. Reference points for
// a report, not medical advice and not a prescription.
import type { NutrientCode } from './registry'

export type DriSex = 'male' | 'female' | 'other'

interface Dri {
  /** [male, female] for adults 19-50; `older` overrides from an age on */
  value: [number, number]
  older?: { from: number; value: [number, number] }[]
  /** [male, female] for 14 to 18 year olds, where it differs from adults; `ul` likewise */
  teen?: { value?: [number, number]; ul?: number }
  /** tolerable upper intake level, if one applies to the whole diet */
  ul?: number
  /** a ceiling, not a goal (sodium) */
  limit?: boolean
}

const DRI: Partial<Record<NutrientCode, Dri>> = {
  vitamin_a: { value: [900, 700], ul: 3000, teen: { ul: 2800 } },
  vitamin_c: { value: [90, 75], ul: 2000, teen: { value: [75, 65], ul: 1800 } },
  vitamin_d: { value: [15, 15], older: [{ from: 71, value: [20, 20] }], ul: 100 },
  vitamin_e: { value: [15, 15], ul: 1000, teen: { ul: 800 } },
  vitamin_k: { value: [120, 90], teen: { value: [75, 75] } },
  vitamin_b1: { value: [1.2, 1.1], teen: { value: [1.2, 1.0] } },
  vitamin_b2: { value: [1.3, 1.1], teen: { value: [1.3, 1.0] } },
  vitamin_b3: { value: [16, 14] },
  vitamin_b5: { value: [5, 5] },
  vitamin_b6: {
    value: [1.3, 1.3],
    older: [{ from: 51, value: [1.7, 1.5] }],
    ul: 100,
    teen: { value: [1.3, 1.2], ul: 80 }
  },
  vitamin_b7: { value: [30, 30], teen: { value: [25, 25] } },
  vitamin_b9: { value: [400, 400] },
  vitamin_b12: { value: [2.4, 2.4] },
  calcium: {
    value: [1000, 1000],
    older: [
      { from: 51, value: [1000, 1200] },
      { from: 71, value: [1200, 1200] }
    ],
    ul: 2500,
    teen: { value: [1300, 1300], ul: 3000 }
  },
  iron: { value: [8, 18], older: [{ from: 51, value: [8, 8] }], ul: 45, teen: { value: [11, 15] } },
  magnesium: { value: [400, 310], older: [{ from: 31, value: [420, 320] }], teen: { value: [410, 360] } },
  phosphorus: { value: [700, 700], ul: 4000, teen: { value: [1250, 1250] } },
  potassium: { value: [3400, 2600], teen: { value: [3000, 2300] } },
  zinc: { value: [11, 8], ul: 40, teen: { value: [11, 9], ul: 34 } },
  copper: { value: [0.9, 0.9], ul: 10, teen: { value: [0.89, 0.89], ul: 8 } },
  manganese: { value: [2.3, 1.8], ul: 11, teen: { value: [2.2, 1.6], ul: 9 } },
  selenium: { value: [55, 55], ul: 400 },
  iodine: { value: [150, 150], ul: 1100, teen: { ul: 900 } },
  omega3_ala: { value: [1.6, 1.1] },
  sodium: { value: [2300, 2300], limit: true },
  caffeine: { value: [400, 400], limit: true, teen: { value: [100, 100] } }
}

export const DRI_CODES = Object.keys(DRI) as NutrientCode[]

/** The reference value for this person, or null when we have none for the nutrient. */
export function referenceFor(
  code: NutrientCode,
  sex: DriSex,
  age: number
): { value: number; ul: number | null; limit: boolean } | null {
  const d = DRI[code]
  if (!d) return null
  const teen = age < 19 ? d.teen : undefined
  let pair = teen?.value ?? d.value
  for (const o of d.older ?? []) if (age >= o.from) pair = o.value
  const value = sex === 'male' ? pair[0] : sex === 'female' ? pair[1] : (pair[0] + pair[1]) / 2
  return { value, ul: teen?.ul ?? d.ul ?? null, limit: !!d.limit }
}

/**
 * Sex and age as the formulas use them. "Other" may pick which set to calculate with (their body,
 * their call); without a pick it is the average of both. Reference values start at 14 years.
 * What is not known yet counts as an adult average: both sexes, 30 years.
 */
export function referencePerson(
  p: { sex?: DriSex | null; calcAs?: 'male' | 'female'; birthYear?: number | null } | undefined,
  year = new Date().getFullYear()
): { sex: DriSex; age: number } {
  const sex = !p?.sex ? 'other' : p.sex === 'other' && p.calcAs ? p.calcAs : p.sex
  return { sex, age: p?.birthYear ? Math.min(100, Math.max(14, year - p.birthYear)) : 30 }
}

/**
 * The body the reference values are for: with the gym's profile plugged in (the one API), its sex
 * and birth year win over the copies the setup screen saved, as in the check-in (withGymBody), and
 * count even when the setup was never run.
 */
export function referenceBody<P extends { sex?: DriSex | null; calcAs?: 'male' | 'female'; birthYear?: number | null }>(
  p: P | undefined,
  gym: { sex: 'male' | 'female' | null; birthYear: number | null } | null
): { sex?: DriSex | null; calcAs?: 'male' | 'female'; birthYear?: number | null } | undefined {
  if (!gym || (!gym.sex && !gym.birthYear)) return p
  return { sex: gym.sex ?? p?.sex, calcAs: gym.sex ? undefined : p?.calcAs, birthYear: gym.birthYear ?? p?.birthYear }
}

export type DriStatus = 'low' | 'close' | 'good' | 'high' | 'unknown'

/**
 * How an average compares: below 70 % is low, below 100 % close, then good; above the upper limit
 * (or above a ceiling like sodium) is high. Too little data to say is "unknown", never "low".
 */
export function driStatus(
  avg: number,
  ref: { value: number; ul: number | null; limit: boolean },
  coverage: number
): DriStatus {
  if (coverage < 0.6) return 'unknown'
  if (ref.limit) return avg > ref.value ? 'high' : 'good'
  if (ref.ul !== null && avg > ref.ul) return 'high'
  const pct = avg / ref.value
  return pct < 0.7 ? 'low' : pct < 1 ? 'close' : 'good'
}
