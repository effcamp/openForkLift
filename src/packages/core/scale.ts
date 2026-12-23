// The rules around a reading from a body scale (the app's lib/scale.ts): whose body the values are
// worked out for, and whether the person on it can be the owner of this profile at all.
import type { ISODate, WeightUnit } from './model.ts'
import { daysBetween, isDay, today } from './time.ts'
import { LB_PER_KG } from './units.ts'
import { readingsOf } from './weigh-ins.ts'

/** What the scale's formulas need to know about a person. */
export interface ScalePerson {
  male: boolean
  age: number
  heightCm: number
}
/** What is not filled in yet. `calcAs`: the sex is neither, and the formulas know only two. */
export type ScaleMissing = 'height' | 'birthYear' | 'sex' | 'calcAs'

const over0 = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/**
 * The person of a profile, or what is missing. The age is the year minus the year of birth: the day is
 * not known, so before the birthday it is a year too many, which is about 0.1 % of body fat.
 */
export function scalePerson(
  body: { sex?: unknown; calcAs?: unknown; birthYear?: unknown; heightCm?: unknown },
  year: number
): { person: ScalePerson; missing: [] } | { person: null; missing: ScaleMissing[] } {
  const sex = body.sex === 'other' ? body.calcAs : body.sex
  const born = over0(body.birthYear)
  const heightCm = over0(body.heightCm)
  const missing: ScaleMissing[] = []
  if (heightCm === null) missing.push('height')
  if (born === null || born >= year) missing.push('birthYear')
  if (sex !== 'male' && sex !== 'female') missing.push(body.sex === 'other' ? 'calcAs' : 'sex')
  if (missing.length || heightCm === null || born === null) return { person: null, missing }
  return { person: { male: sex === 'male', age: year - born, heightCm }, missing: [] }
}

/* Within a day a weight moves by a kilo or three with food, water and clothes, and over weeks by
   under a kilo a week. Past that it is somebody else, or it cannot be told: two people of the same
   weight look the same to a scale. */
const DAY_KG = 4
const GROWS_KG = 0.15
const MOST_KG = 10

/** How far a weight may be from a weigh-in of `days` ago and still be the same person's, in kg. */
export const ownWeightRange = (days: number): number => Math.min(MOST_KG, DAY_KG + GROWS_KG * Math.max(0, days))

/** The last weigh-in of the newest day with a weight, whatever order the days are in, in kg. */
export function lastWeighIn(
  weighIns: readonly ({ d?: unknown; w?: unknown; ins?: unknown } | null | undefined)[] | null | undefined,
  unit: WeightUnit | undefined
): { d: ISODate; kg: number } | null {
  let last: { d: string; w: number } | null = null
  for (const b of weighIns ?? []) {
    // Not the day's value, which may be the morning's.
    const w = over0(readingsOf(b).at(-1)?.w)
    if (w === null || typeof b?.d !== 'string' || !isDay(b.d)) continue
    if (!last || b.d >= last.d) last = { d: b.d, w }
  }
  return last && { d: last.d, kg: unit === 'lb' ? last.w / LB_PER_KG : last.w }
}

/** `own`: close to the last weigh-in. `other`: too far from it. `unknown`: there is none to tell by. */
export type Whose = 'own' | 'other' | 'unknown'

/** Whether the person on the scale can be the one whose weigh-ins these are. */
export function whoseWeight(
  kg: number,
  weighIns: Parameters<typeof lastWeighIn>[0],
  unit: WeightUnit | undefined,
  day: ISODate = today()
): Whose {
  const last = lastWeighIn(weighIns, unit)
  if (!last) return 'unknown'
  return Math.abs(kg - last.kg) <= ownWeightRange(daysBetween(last.d, day)) ? 'own' : 'other'
}
