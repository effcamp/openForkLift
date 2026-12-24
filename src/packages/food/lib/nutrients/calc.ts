// Nutrient calculation engine. Pure functions, no I/O; every consumer (diary, recipes,
// supplements, AI confirmation, analytics) goes through here so scaling and the
// unknown-vs-zero rules are implemented exactly once.

import { NUTRIENT_CODES, type NutrientCode, type NutrientFlags, type NutrientMap } from './registry'
import { ConversionError, isMassUnit, isVolumeUnit, MASS_UNITS, VOLUME_UNITS, type BasisUnit } from './units'

export interface Serving {
  id: string
  label: string
  /** How much of `unit` one serving is: 30 (g), 250 (ml) or 1 (serving). */
  quantity: number
  unit: 'g' | 'ml' | 'serving'
}

export interface NutritionBasis {
  /** Nutrients are given per 100 g, per 100 ml, or per 1 serving (labels that never state a weight). */
  basisUnit: BasisUnit
  nutrients: NutrientMap
  flags?: NutrientFlags
  /** g per ml, when known. Without it g and ml amounts cannot be converted. */
  density?: number | null
  servings?: Serving[]
  defaultServingId?: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
}

export interface QuantityInput {
  amount: number
  /** g, kg, oz, lb, ml, l, fl_oz, cup, tbsp, tsp, `serving`, `serving:<id>` or `package`. */
  unit: string
}

export const basisAmount = (u: BasisUnit) => (u === 'serving' ? 1 : 100)

function findServing(food: NutritionBasis, id?: string): Serving {
  const list = food.servings ?? []
  const s = id ? list.find((x) => x.id === id) : (list.find((x) => x.id === food.defaultServingId) ?? list[0])
  if (!s) throw new ConversionError('This food has no serving size defined', 'no_serving')
  return s
}

/** Resolve an amount in any supported unit to an amount in the food's basis unit. */
export function resolveToBasis(food: NutritionBasis, q: QuantityInput): number {
  if (!Number.isFinite(q.amount) || q.amount <= 0) throw new ConversionError('Amount must be a positive number', 'invalid_amount')
  const { unit } = q

  if (unit === 'serving' || unit.startsWith('serving:')) {
    const s = findServing(food, unit.includes(':') ? unit.slice(8) : undefined)
    if (s.unit === 'serving') {
      if (food.basisUnit !== 'serving') throw new ConversionError('Serving has no weight', 'serving_basis')
      return q.amount * s.quantity
    }
    return q.amount * resolveToBasis(food, { amount: s.quantity, unit: s.unit })
  }
  if (unit === 'package') {
    if (!food.packageQuantity) throw new ConversionError('Package size unknown', 'no_serving')
    return q.amount * resolveToBasis(food, { amount: food.packageQuantity.quantity, unit: food.packageQuantity.unit })
  }

  let grams: number | null = null
  let ml: number | null = null
  if (isMassUnit(unit)) grams = q.amount * MASS_UNITS[unit]
  else if (isVolumeUnit(unit)) ml = q.amount * VOLUME_UNITS[unit]
  else throw new ConversionError(`Unknown unit "${unit}"`, 'unknown_unit')
  return measuredToBasis(food, grams, ml)
}

// A weight or a volume in the food's basis unit, through its density or a serving that states one.
function measuredToBasis(food: NutritionBasis, grams: number | null, ml: number | null): number {
  const d = food.density && food.density > 0 ? food.density : null
  if (food.basisUnit === 'g') {
    if (grams !== null) return grams
    if (!d) throw new ConversionError('Density unknown: log this food by weight', 'needs_density')
    return ml! * d
  }
  if (food.basisUnit === 'ml') {
    if (ml !== null) return ml
    if (!d) throw new ConversionError('Density unknown: log this food by volume', 'needs_density')
    return grams! / d
  }
  // basis "serving": convert through a serving that states a weight or volume
  const sv = (food.servings ?? []).find((s) => (grams !== null ? s.unit === 'g' : s.unit === 'ml') && s.quantity > 0)
  if (!sv) throw new ConversionError('Label states nutrients per serving only: log servings', 'serving_basis')
  return (grams ?? ml!) / sv.quantity
}

/** Whether an amount in this unit can be worked out for this food. */
export function canMeasure(food: NutritionBasis, q: QuantityInput): boolean {
  try {
    resolveToBasis(food, q)
    return true
  } catch {
    return false
  }
}

/** Multiply every known value. Unknowns stay unknown; zero stays zero. */
export function scaleNutrients(n: NutrientMap, factor: number): NutrientMap {
  const out: NutrientMap = {}
  for (const code of Object.keys(n) as NutrientCode[]) {
    const v = n[code]
    if (v !== undefined) out[code] = v * factor
  }
  return out
}

/** Grams (or ml) this quantity corresponds to, when that is knowable. */
export function equivalentAmount(food: NutritionBasis, q: QuantityInput): { quantity: number; unit: 'g' | 'ml' } | null {
  try {
    const b = resolveToBasis(food, q)
    if (food.basisUnit === 'g') return { quantity: b, unit: 'g' }
    if (food.basisUnit === 'ml') return { quantity: b, unit: 'ml' }
    const sv = (food.servings ?? []).find((s) => s.unit === 'g' || s.unit === 'ml')
    return sv ? { quantity: b * sv.quantity, unit: sv.unit as 'g' | 'ml' } : null
  } catch {
    return null
  }
}

export function gramsOf(food: NutritionBasis, q: QuantityInput): number | null {
  const eq = equivalentAmount(food, q)
  if (!eq) return null
  if (eq.unit === 'g') return eq.quantity
  return food.density ? eq.quantity * food.density : null
}

export interface ScaledNutrition {
  nutrients: NutrientMap
  flags: NutrientFlags
  basisQuantity: number
  equivalent: { quantity: number; unit: 'g' | 'ml' } | null
}

export function nutrientsFor(food: NutritionBasis, q: QuantityInput): ScaledNutrition {
  const basisQuantity = resolveToBasis(food, q)
  return {
    nutrients: scaleNutrients(food.nutrients, basisQuantity / basisAmount(food.basisUnit)),
    flags: { ...(food.flags ?? {}) },
    basisQuantity,
    equivalent: equivalentAmount(food, q),
  }
}

export interface NutrientTotals {
  totals: NutrientMap
  flags: NutrientFlags
  /** For each nutrient known by at least one item: how many items did NOT know it. */
  missing: Partial<Record<NutrientCode, number>>
  count: number
}

/**
 * Sum nutrients across items. A nutrient known by every item is a plain total. A nutrient
 * known by some is a lower bound and gets the `partial` flag plus a missing count. A
 * nutrient known by none is absent from the result: it is not zero.
 */
export function sumNutrients(items: ReadonlyArray<{ nutrients: NutrientMap; flags?: NutrientFlags }>): NutrientTotals {
  const totals: NutrientMap = {}
  const flags: NutrientFlags = {}
  const missing: Partial<Record<NutrientCode, number>> = {}
  for (const code of NUTRIENT_CODES) {
    let sum = 0
    let known = 0
    let estimated = false
    for (const it of items) {
      const v = it.nutrients[code]
      if (v === undefined) continue
      sum += v
      known++
      const f = it.flags?.[code]
      if (f === 'estimated' || f === 'partial') estimated = true
    }
    if (known === 0) continue
    totals[code] = sum
    if (known < items.length) {
      flags[code] = 'partial'
      missing[code] = items.length - known
    } else if (estimated) flags[code] = 'estimated'
  }
  return { totals, flags, missing, count: items.length }
}

export interface RecipeIngredientInput {
  food: NutritionBasis
  quantity: QuantityInput
}

export interface RecipeResult {
  total: NutrientMap
  flags: NutrientFlags
  missing: Partial<Record<NutrientCode, number>>
  /** Sum of ingredient weights, or null when any ingredient cannot be expressed in grams. */
  rawWeightG: number | null
  /** cookedWeightG when given, else rawWeightG. */
  weightG: number | null
  perServing: NutrientMap
  /** A basis usable for logging the recipe like any food. */
  basis: NutritionBasis
}

export function computeRecipe(ingredients: RecipeIngredientInput[], opts: { servings: number; cookedWeightG?: number | null }): RecipeResult {
  if (!(opts.servings > 0)) throw new ConversionError('Servings must be positive', 'invalid_amount')
  const scaled = ingredients.map((i) => nutrientsFor(i.food, i.quantity))
  const sum = sumNutrients(scaled)
  const flags: NutrientFlags = {}
  for (const code of Object.keys(sum.totals) as NutrientCode[]) flags[code] = sum.flags[code] === 'partial' ? 'partial' : 'calculated'

  let rawWeightG: number | null = 0
  for (const i of ingredients) {
    const g = gramsOf(i.food, i.quantity)
    if (g === null) {
      rawWeightG = null
      break
    }
    rawWeightG += g
  }
  const weightG = opts.cookedWeightG && opts.cookedWeightG > 0 ? opts.cookedWeightG : rawWeightG
  const perServing = scaleNutrients(sum.totals, 1 / opts.servings)

  const basis: NutritionBasis =
    weightG && weightG > 0
      ? {
          basisUnit: 'g',
          nutrients: scaleNutrients(sum.totals, 100 / weightG),
          flags,
          servings: [{ id: 'portion', label: 'portion', quantity: weightG / opts.servings, unit: 'g' }],
          defaultServingId: 'portion',
        }
      : {
          basisUnit: 'serving',
          nutrients: perServing,
          flags,
          servings: [{ id: 'portion', label: 'portion', quantity: 1, unit: 'serving' }],
          defaultServingId: 'portion',
        }
  return { total: sum.totals, flags, missing: sum.missing, rawWeightG, weightG, perServing, basis }
}

/** Energy from macros with Atwater general factors. Only used to flag inconsistent labels, never to fill gaps. */
export function atwaterKcal(n: NutrientMap): number | null {
  if (n.protein === undefined || n.carbohydrate === undefined || n.fat === undefined) return null
  return n.protein * 4 + n.carbohydrate * 4 + n.fat * 9 + (n.alcohol ?? 0) * 7 + (n.fibre ?? 0) * 2
}

/** True when stated energy and the macros disagree by more than 25 % (and 40 kcal). */
export function energyLooksInconsistent(n: NutrientMap): boolean {
  const a = atwaterKcal(n)
  if (a === null || n.energy === undefined) return false
  const diff = Math.abs(a - n.energy)
  return diff > 40 && diff > 0.25 * Math.max(a, n.energy)
}

/** kJ typed as kcal, or a pack's values typed as per 100 g: nothing has more than 900 kcal or 100 g protein in 100 g. */
export const implausible = (n: Partial<Record<string, number>>): boolean =>
  (n.energy ?? 0) > 900 || (n.protein ?? 0) > 100 || (n.fat ?? 0) > 100 || (n.carbohydrate ?? 0) > 100
