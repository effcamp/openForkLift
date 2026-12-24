// Recipes: nutrition worked out from the ingredients, never typed in. A port of nutrition's
// computeRecipe (lib/nutrients/calc.ts), so the editor shows the numbers as you type; the server
// works the recipe out again with the same rules when it is saved. A recipe whose weight is known
// (the cooked weight, or the ingredients' own) is logged per 100 g with a portion as a unit;
// otherwise per portion.
import { t } from '@forklift/core/i18n'
import { basisOf, defaultAmount, equivalentOf, nutrientsFor, toBasis } from './food-amount.ts'
import { measuredBy, type VolumeWeight } from './food-weights.ts'
import { sameNameText } from './food-names.ts'
import type {
  DiaryEntry,
  Food,
  NutrientFlags,
  NutrientMap,
  NutritionBasis,
  Recipe,
  RecipeBody,
  RecipeDraft
} from '@forklift/contract/food/types'

/** One ingredient in the editor. */
export interface Ingredient {
  key: string
  foodId: string
  name: string
  brand: string | null
  basis: NutritionBasis
  amount: number | null
  unit: string
  /** the recipe's own words for it, when imported */
  line?: string
  /** other foods that line may mean, in words: they are called the same */
  also?: string | null
}

export interface RecipeResult {
  total: NutrientMap
  /** 'partial' where some ingredient did not say how much it holds */
  flags: NutrientFlags
  perServing: NutrientMap
  /** the ingredients' weight before cooking, when every one can be weighed */
  rawWeightG: number | null
  /** the cooked weight if given, else the raw weight */
  weightG: number | null
  basis: NutritionBasis
}

/** Grams this amount weighs, when that can be told (a liquid needs its density). */
export function gramsOf(b: NutritionBasis, amount: number, unit: string): number | null {
  const q = toBasis(b, amount, unit)
  if (q == null) return null
  if (b.basisUnit === 'g') return q
  if (b.basisUnit === 'ml') return b.density ? q * b.density : null
  const sv = (b.servings ?? []).find(s => s.unit === 'g' || s.unit === 'ml')
  if (!sv) return null
  return sv.unit === 'g' ? q * sv.quantity : b.density ? q * sv.quantity * b.density : null
}

const scale = (n: NutrientMap, k: number): NutrientMap => {
  const out: NutrientMap = {}
  for (const [code, v] of Object.entries(n)) if (typeof v === 'number') out[code] = v * k
  return out
}

/**
 * The recipe's numbers, or 'unit' when an ingredient's amount cannot be worked out in its unit.
 * Ingredients without an amount are left out, as the editor saves them.
 */
export function computeRecipe(
  ings: Pick<Ingredient, 'basis' | 'amount' | 'unit'>[],
  servings: number,
  cookedWeightG: number | null = null
): RecipeResult | 'unit' | null {
  const used = ings.filter(i => i.amount && i.amount > 0)
  if (!used.length || !(servings > 0)) return null
  const scaled: NutrientMap[] = []
  for (const i of used) {
    const n = nutrientsFor(i.basis, i.amount!, i.unit)
    if (!n) return 'unit'
    scaled.push(n)
  }
  const total: NutrientMap = {}
  const flags: NutrientFlags = {}
  const codes = new Set(scaled.flatMap(n => Object.keys(n)))
  for (const code of codes) {
    let sum = 0
    let known = 0
    for (const n of scaled)
      if (typeof n[code] === 'number') {
        sum += n[code]!
        known++
      }
    total[code] = sum
    flags[code] = known < scaled.length ? 'partial' : 'calculated'
  }
  let rawWeightG: number | null = 0
  for (const i of used) {
    const g = gramsOf(i.basis, i.amount!, i.unit)
    if (g == null) {
      rawWeightG = null
      break
    }
    rawWeightG += g
  }
  const weightG = cookedWeightG && cookedWeightG > 0 ? cookedWeightG : rawWeightG
  const perServing = scale(total, 1 / servings)
  const basis: NutritionBasis =
    weightG && weightG > 0
      ? {
          basisUnit: 'g',
          nutrients: scale(total, 100 / weightG),
          servings: [{ id: 'portion', label: 'portion', quantity: weightG / servings, unit: 'g' }],
          defaultServingId: 'portion'
        }
      : {
          basisUnit: 'serving',
          nutrients: perServing,
          servings: [{ id: 'portion', label: 'portion', quantity: 1, unit: 'serving' }],
          defaultServingId: 'portion'
        }
  return { total, flags, perServing, rawWeightG, weightG, basis }
}

/**
 * What a saved recipe is logged from, as the server will log it (snapshotFromRecipe): per 100 g
 * with one portion as a unit when its weight is known, else per portion. `portion` names the unit.
 */
export function recipeBasis(r: Pick<Recipe, 'servings' | 'nutrition'>, portion: string): NutritionBasis {
  const { weightG, perServing } = r.nutrition
  if (weightG && weightG > 0) {
    return {
      basisUnit: 'g',
      nutrients: scale(perServing, (r.servings * 100) / weightG),
      servings: [{ id: 'portion', label: portion, quantity: weightG / r.servings, unit: 'g' }],
      defaultServingId: 'portion'
    }
  }
  return {
    basisUnit: 'serving',
    nutrients: perServing,
    servings: [{ id: 'portion', label: portion, quantity: 1, unit: 'serving' }],
    defaultServingId: 'portion'
  }
}

/** A link to a recipe page, as opposed to a pasted list of ingredients. */
export const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim())

/** Where a new ingredient starts: one piece or label serving, else 100 g or ml. */
export function startOf(b: NutritionBasis): { amount: number; unit: string } {
  const d = defaultAmount(b)
  return d.unit.startsWith('serving') ? { amount: 1, unit: d.unit } : d
}

/** A food picked as an ingredient; `said` is what this person says a volume of it weighs. */
export function ingredientOf(f: Food, key: string, line?: string, said?: VolumeWeight): Ingredient {
  const basis = basisOf(f)
  const s = startOf(measuredBy(basis, said))
  return {
    key,
    foodId: f.id,
    name: f.name,
    brand: f.brand,
    basis,
    amount: s.amount,
    unit: s.unit,
    ...(line ? { line } : {})
  }
}

/**
 * A food of the diary as an ingredient, at the amount that was logged. Null for what has no food of
 * its own to add: a recipe, or a quick entry. An amount the entry's food cannot weigh any more (a
 * portion named since) is taken as its weight, or else as the food's own start; for one still
 * waiting to be sent it stays as logged, as only the server may know that unit. The person's own
 * portion ("my scoop") goes in as its weight: the server takes a recipe's amounts in the food's units.
 */
export function ingredientOfEntry(
  e: Pick<
    DiaryEntry,
    'foodId' | 'name' | 'brand' | 'amount' | 'unit' | 'equivalentQuantity' | 'equivalentUnit' | 'snapshot'
  >,
  key: string
): Ingredient | null {
  if (!e.foodId) return null
  const basis = basisOf(e.snapshot)
  const own = e.unit.startsWith('serving:u-') ? equivalentOf(basis, e.amount, e.unit) : null
  const logged = own ? { amount: own.quantity, unit: own.unit } : { amount: e.amount, unit: e.unit }
  const tries = [logged, { amount: e.equivalentQuantity, unit: e.equivalentUnit }]
  const at = tries.find(
    (x): x is { amount: number; unit: string } => !!x.amount && !!x.unit && !!nutrientsFor(basis, x.amount, x.unit)
  )
  const start = e.snapshot.source === 'pending' ? logged : startOf(basis)
  return { key, foodId: e.foodId, name: e.name, brand: e.brand, basis, ...(at ?? start) }
}

/**
 * The ingredients of a saved recipe, back in the editor. One whose food was deleted goes by the copy the
 * recipe has of it: sent with that food's old id, the server keeps it (modules/recipes/ingredients.ts).
 */
export function ingredientsOf(r: {
  ingredients: (Omit<Recipe['ingredients'][number], 'id'> & { id?: string })[]
}): Ingredient[] {
  return r.ingredients.flatMap((i, at) => {
    const foodId = i.foodId ?? i.snapshot.foodId
    if (!foodId) return []
    return {
      key: i.id ?? `${at}`,
      foodId,
      name: i.name,
      brand: i.brand,
      basis: basisOf(i.snapshot),
      amount: i.amount,
      unit: i.unit
    }
  })
}

/**
 * An imported draft split in two: the lines matched to a food, at the amount the page gave (none, for the
 * person to fill in, when it gave none that fits the food), and the lines still to place.
 */
export function placeDraft(
  d: RecipeDraft,
  newKey: () => string
): { placed: Ingredient[]; unplaced: { line: string; query: string }[] } {
  const placed: Ingredient[] = []
  const unplaced: { line: string; query: string }[] = []
  for (const i of d.ingredients) {
    if (!i.food) {
      unplaced.push({ line: i.line, query: i.query })
      continue
    }
    const ing = ingredientOf(i.food, newKey(), i.line)
    const fits = i.amount && i.amount > 0 && nutrientsFor(ing.basis, i.amount, i.unit)
    ing.amount = fits ? i.amount : null
    ing.also = sameNameText(i.sameName)
    if (fits) ing.unit = i.unit
    placed.push(ing)
  }
  return { placed, unplaced }
}

/** The body for POST or PUT /recipes; ingredients without an amount are dropped. */
export function recipeBody(
  name: string,
  servings: number,
  cookedWeightG: number | null,
  ings: Ingredient[],
  notes?: string | null
): RecipeBody {
  return {
    name: name.trim(),
    servings,
    cookedWeightG: cookedWeightG && cookedWeightG > 0 ? cookedWeightG : null,
    ...(notes !== undefined ? { notes } : {}),
    ingredients: ings
      .filter(i => i.amount && i.amount > 0)
      .map(i => ({ foodId: i.foodId, amount: i.amount!, unit: i.unit }))
  }
}

/** Why an import did not work, in words: the server's codes (recipes/import, server/publicFetch.ts). */
export function importErrorText(e: { status?: number; code?: string; message?: string }): string {
  if (e.code === 'no_recipe') return t('No recipe found there. Paste the list of ingredients instead.')
  if (e.code === 'bad_url' || e.code === 'fetch_failed')
    return t('Could not open that page. Paste the list of ingredients instead.')
  if (e.status === 429) return t('Too many tries. Wait a minute and try again.')
  return e.message || t('Something went wrong. Try again.')
}
