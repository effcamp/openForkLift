// Supplement ingredient normalisation and nutrient contribution.

import type { NutrientCode, NutrientFlags, NutrientMap } from '@/lib/nutrients/registry'
import { isNutrientCode, NUTRIENT_BY_CODE } from '@/lib/nutrients/registry'
import { convertNutrientMass, parseNutrientUnit } from '@/lib/nutrients/units'
import type { SupplementCategory, SupplementSnapshot } from '@/db/schema'
import { COMPOUND_BY_ID, elementalFromCompound, VITAMIN_D_IU_PER_UG } from './compounds'

export type AmountBasis = 'nutrient' | 'compound' | 'ingredient'

export interface IngredientInput {
  name: string
  amount: number | null
  unit: string | null
  form?: string | null
  amountBasis: AmountBasis
  nutrientCode?: string | null
  /** For amountBasis 'compound': an id from COMPOUNDS to calculate the elemental amount. */
  compoundId?: string | null
  /** For amountBasis 'compound': the elemental amount if the label states it as well. */
  declaredElemental?: { amount: number; unit: string } | null
  notes?: string | null
}

export interface NormalizedIngredient {
  name: string
  amount: number | null
  unit: string | null
  form: string | null
  amountBasis: AmountBasis
  nutrientCode: NutrientCode | null
  elementalAmount: number | null
  elementalSource: 'declared' | 'calculated' | null
  notes: string | null
}

/** Convert a declared amount into the nutrient's canonical unit, or null if that is not exact. */
export function toCanonical(code: NutrientCode, amount: number, unitRaw: string): { value: number; calculated: boolean } | null {
  const target = NUTRIENT_BY_CODE[code].unit
  const raw = unitRaw.trim().toLowerCase().replace(/\s+(dfe|rae|ne|ate)$/, '')
  if (raw === 'iu') {
    // Only vitamin D has a form-independent IU factor. Vitamin A and E IU depend on the form.
    if (code === 'vitamin_d') return { value: convertNutrientMass(amount / VITAMIN_D_IU_PER_UG, 'µg', target as 'g'), calculated: true }
    return null
  }
  const unit = parseNutrientUnit(raw.replace(/[{}]/g, ''))
  if (target === 'kcal') return unit === 'kcal' ? { value: amount, calculated: false } : null
  if (unit === 'g' || unit === 'mg' || unit === 'µg') return { value: convertNutrientMass(amount, unit, target), calculated: false }
  return null
}

// A compound's elemental amount: as the label declares it, else worked out from the compound's mass.
function compoundElemental(
  i: IngredientInput,
  compound: (typeof COMPOUND_BY_ID)[string] | undefined,
  nutrientCode: NutrientCode | null,
): { elementalAmount: number; elementalSource: 'declared' | 'calculated' } | null {
  if (nutrientCode && i.declaredElemental) {
    const c = toCanonical(nutrientCode, i.declaredElemental.amount, i.declaredElemental.unit)
    return c ? { elementalAmount: c.value, elementalSource: 'declared' } : null
  }
  if (!compound || i.amount === null || !i.unit) return null
  const u = parseNutrientUnit(i.unit)
  if (u !== 'g' && u !== 'mg' && u !== 'µg') return null
  const el = elementalFromCompound(compound.id, i.amount)
  const target = NUTRIENT_BY_CODE[compound.nutrient].unit
  if (el === null || target === 'kcal') return null
  return { elementalAmount: convertNutrientMass(el, u, target), elementalSource: 'calculated' }
}

export function normalizeIngredient(i: IngredientInput): NormalizedIngredient {
  const code = i.nutrientCode && isNutrientCode(i.nutrientCode) ? i.nutrientCode : null
  let elementalAmount: number | null = null
  let elementalSource: 'declared' | 'calculated' | null = null
  let nutrientCode: NutrientCode | null = code

  if (i.amountBasis === 'nutrient' && code && i.amount !== null && i.unit) {
    const c = toCanonical(code, i.amount, i.unit)
    if (c) {
      elementalAmount = c.value
      elementalSource = c.calculated ? 'calculated' : 'declared'
    }
  } else if (i.amountBasis === 'compound') {
    const compound = i.compoundId ? COMPOUND_BY_ID[i.compoundId] : undefined
    if (compound) nutrientCode = compound.nutrient
    const el = compoundElemental(i, compound, nutrientCode)
    if (el) ({ elementalAmount, elementalSource } = el)
  }
  return {
    name: i.name.trim().slice(0, 160),
    amount: i.amount,
    unit: i.unit,
    form: i.form?.trim() || (i.compoundId ? (COMPOUND_BY_ID[i.compoundId]?.name ?? null) : null),
    amountBasis: i.amountBasis,
    nutrientCode,
    elementalAmount,
    elementalSource,
    notes: i.notes ?? null,
  }
}

/**
 * Nutrients contributed by `servings` of a supplement. Only ingredients with a declared or
 * exactly calculated amount count. If a label lists the same nutrient twice (an elemental
 * row and a compound row), the declared row wins and the other is ignored, so nothing is
 * counted twice.
 */
export function supplementContribution(snapshot: Pick<SupplementSnapshot, 'ingredients'>, servings: number): { nutrients: NutrientMap; flags: NutrientFlags } {
  const best = new Map<NutrientCode, { value: number; source: 'declared' | 'calculated' }>()
  for (const ing of snapshot.ingredients) {
    if (!ing.nutrientCode || ing.elementalAmount === null || !isNutrientCode(ing.nutrientCode)) continue
    const src = ing.elementalSource ?? 'declared'
    const prev = best.get(ing.nutrientCode)
    if (!prev) best.set(ing.nutrientCode, { value: ing.elementalAmount, source: src })
    else if (prev.source === 'calculated' && src === 'declared') best.set(ing.nutrientCode, { value: ing.elementalAmount, source: src })
    else if (prev.source === src && src === 'declared' && ing.amountBasis === 'nutrient') {
      // two declared rows for the same nutrient on one label: keep the larger (a total row),
      // never add them up
      prev.value = Math.max(prev.value, ing.elementalAmount)
    }
  }
  const nutrients: NutrientMap = {}
  const flags: NutrientFlags = {}
  for (const [code, v] of best) {
    nutrients[code] = v.value * servings
    if (v.source === 'calculated') flags[code] = 'calculated'
  }
  return { nutrients, flags }
}

const NAME_TO_CODE: [RegExp, NutrientCode][] = [
  [/^calories$|^energy$/i, 'energy'],
  [/^(total )?fat( \(unspecified\))?$/i, 'fat'],
  [/^saturated fat/i, 'saturated_fat'],
  [/^trans fat/i, 'trans_fat'],
  [/^cholesterol$/i, 'cholesterol'],
  [/^(total )?carbohydrates?$/i, 'carbohydrate'],
  [/^(total )?sugars?$/i, 'sugars'],
  [/^(dietary )?fib(er|re)$/i, 'fibre'],
  [/^(total )?protein( \(unspecified\))?$/i, 'protein'],
  [/^sodium$/i, 'sodium'],
  [/^potassium$/i, 'potassium'],
  [/^calcium$/i, 'calcium'],
  [/^magnesium$/i, 'magnesium'],
  [/^phosphorus$/i, 'phosphorus'],
  [/^iron$/i, 'iron'],
  [/^zinc$/i, 'zinc'],
  [/^copper$/i, 'copper'],
  [/^manganese$/i, 'manganese'],
  [/^selenium$/i, 'selenium'],
  [/^iodine$/i, 'iodine'],
  [/^vitamin a$/i, 'vitamin_a'],
  [/^(thiamin|vitamin b1)$/i, 'vitamin_b1'],
  [/^(riboflavin|vitamin b2)$/i, 'vitamin_b2'],
  [/^(niacin|vitamin b3)$/i, 'vitamin_b3'],
  [/^(pantothenic acid|vitamin b5)$/i, 'vitamin_b5'],
  [/^vitamin b6$/i, 'vitamin_b6'],
  [/^(biotin|vitamin b7)$/i, 'vitamin_b7'],
  [/^(folate|folic acid|vitamin b9)$/i, 'vitamin_b9'],
  [/^vitamin b12$/i, 'vitamin_b12'],
  [/^vitamin c$/i, 'vitamin_c'],
  [/^vitamin d[23]?$/i, 'vitamin_d'],
  [/^vitamin e$/i, 'vitamin_e'],
  [/^vitamin k[12]?$/i, 'vitamin_k'],
  [/^caffeine$/i, 'caffeine'],
  [/^(epa|eicosapentaenoic acid)$/i, 'omega3_epa'],
  [/^(dha|docosahexaenoic acid)$/i, 'omega3_dha'],
]

export function guessNutrientCode(...names: (string | null | undefined)[]): NutrientCode | null {
  for (const n of names) {
    if (!n) continue
    const s = n.trim()
    for (const [re, code] of NAME_TO_CODE) if (re.test(s)) return code
  }
  return null
}

export function guessCategory(name: string, productType: string | null, ingredientGroups: string[]): SupplementCategory {
  const s = `${name} ${productType ?? ''} ${ingredientGroups.join(' ')}`.toLowerCase()
  if (/creatine/.test(s)) return 'creatine'
  if (/whey|casein|protein powder|plant protein|pea protein|isolate|amino acid\/protein/.test(s) && /protein/.test(s)) return 'protein'
  if (/pre-?workout/.test(s)) return 'preworkout'
  if (/electrolyte/.test(s)) return 'electrolyte'
  if (/omega|fish oil|epa|dha|krill/.test(s)) return 'omega3'
  if (/multi|vitamin and mineral|vitamin & mineral/.test(s)) return 'multivitamin'
  if (/^mineral|\bmineral\b/.test(productType?.toLowerCase() ?? '')) return 'mineral'
  if (/vitamin/.test(s)) return 'vitamin'
  if (/magnesium|zinc|calcium|iron|potassium/.test(s)) return 'mineral'
  return 'other'
}
