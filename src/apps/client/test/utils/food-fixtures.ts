// Made-up foods, recipes and diary days for the food screens' tests, in the shapes the server answers.
import { DRINKS_SLOT, volumeMl, waterMl } from '@forklift/core/water'
import type { DiaryDay, DiaryEntry, Food, NutrientTotals, Recipe } from '@forklift/contract/food/types'

/** A made-up id of the kind the server gives. */
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const aFood = (n: number, name: string, more: Partial<Food> = {}): Food => ({
  id: id(n),
  name,
  brand: null,
  source: 'usda',
  basisUnit: 'g',
  nutrients: { energy: 100, protein: 10, carbohydrate: 8, fat: 3 },
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ...more
})

export const anEntry = (n: number, food: Food, amount: number, more: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: id(n),
  date: '2026-12-15',
  mealSlot: 'lunch',
  position: 0,
  foodId: food.id,
  recipeId: null,
  name: food.name,
  brand: null,
  amount,
  unit: 'g',
  equivalentQuantity: amount,
  equivalentUnit: 'g',
  nutrients: { energy: ((food.nutrients.energy ?? 0) * amount) / 100 },
  nutrientFlags: {},
  snapshot: { source: food.source, basisUnit: food.basisUnit, nutrients: food.nutrients },
  ...more
})

const totalsOf = (entries: DiaryEntry[]): NutrientTotals => ({
  totals: { energy: entries.reduce((sum, e) => sum + (e.nutrients.energy ?? 0), 0) },
  flags: {},
  missing: {},
  count: entries.length
})

/** A day with a lunch, a dinner and drinks, holding what of `entries` is on it. */
export function aDay(date: string, entries: DiaryEntry[]): DiaryDay {
  const on = entries.filter(e => e.date === date)
  const meal = (slot: string, name: string) => {
    const its = on.filter(e => e.mealSlot === slot)
    return { id: slot, name, entries: its, subtotal: totalsOf(its) }
  }
  const drinks = on.filter(e => e.mealSlot === DRINKS_SLOT)
  const water = (list: DiaryEntry[]) => Math.round(list.reduce((sum, e) => sum + waterMl(e), 0))
  return {
    date,
    meals: [meal('lunch', 'Lunch'), meal('dinner', 'Dinner')],
    drinks: {
      entries: drinks.map(e => ({ ...e, ml: Math.round(volumeMl(e)) })),
      ml: water(on),
      mealMl: water(on.filter(e => e.mealSlot !== DRINKS_SLOT)),
      subtotal: totalsOf(drinks)
    },
    totals: { food: totalsOf(on), supplements: totalsOf([]), combined: totalsOf(on) },
    note: null
  }
}

export const aRecipe = (n: number, name: string, foods: [Food, number][], more: Partial<Recipe> = {}): Recipe => ({
  id: id(n),
  name,
  servings: 4,
  cookedWeightG: null,
  notes: null,
  ingredients: foods.map(([f, amount], i) => ({
    id: id(n * 100 + i),
    foodId: f.id,
    amount,
    unit: 'g',
    name: f.name,
    brand: f.brand,
    snapshot: { source: f.source, basisUnit: f.basisUnit, nutrients: f.nutrients }
  })),
  nutrition: { total: {}, perServing: {}, flags: {}, missing: {}, rawWeightG: null, weightG: null },
  ...more
})
