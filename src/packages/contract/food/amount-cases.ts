// What an amount of a food comes to, worked out twice: by the app before it is logged (apps/client,
// lib/food-amount.ts) and by the server when it is (packages/food, lib/nutrients/calc.ts). Both run these
// cases in their tests, so the number in the sheet is the one in the diary.
import type { NutritionBasis } from './types.ts'

/** A can in grams with its serving in ml, before and after somebody says that 125 ml of it is 87.5 g. */
const beans: NutritionBasis = {
  basisUnit: 'g',
  nutrients: { energy: 90 },
  density: null,
  servings: [{ id: 'serving', label: '1/2 cup (125 ml)', quantity: 125, unit: 'ml' }],
  defaultServingId: null,
  packageQuantity: { quantity: 540, unit: 'g' }
}
const weighedBeans: NutritionBasis = { ...beans, density: 0.7 }
/** A tub in grams whose values are per 100 ml, as they were worked out from a serving in ml. */
const hummus: NutritionBasis = {
  basisUnit: 'ml',
  nutrients: { energy: 260 },
  density: null,
  servings: [{ id: 'serving', label: '2 tbsp (30 ml)', quantity: 30, unit: 'ml' }],
  defaultServingId: 'serving',
  packageQuantity: { quantity: 227, unit: 'g' }
}
const weighedHummus: NutritionBasis = { ...hummus, density: 1.04 }
/** A bar whose label says nothing per 100. */
const bar: NutritionBasis = {
  basisUnit: 'serving',
  nutrients: { energy: 200 },
  servings: [{ id: 's1', label: '1 bar', quantity: 60, unit: 'g' }],
  defaultServingId: 's1'
}

/** `kcal` null: it can't be worked out, and neither side may guess. */
export const AMOUNT_CASES: { says: string; food: NutritionBasis; amount: number; unit: string; kcal: number | null }[] =
  [
    { says: 'grams of a food in grams', food: beans, amount: 200, unit: 'g', kcal: 180 },
    { says: 'an ounce', food: beans, amount: 1, unit: 'oz', kcal: 25.514570812 },
    { says: 'its serving in ml, of unknown weight', food: beans, amount: 1, unit: 'serving:serving', kcal: null },
    { says: 'a cup of unknown weight', food: beans, amount: 1, unit: 'cup', kcal: null },
    { says: 'its serving in ml, once weighed', food: weighedBeans, amount: 1, unit: 'serving:serving', kcal: 78.75 },
    { says: 'ml, once weighed', food: weighedBeans, amount: 100, unit: 'ml', kcal: 63 },
    { says: 'half a cup, once weighed', food: weighedBeans, amount: 0.5, unit: 'cup', kcal: 74.5252944975 },
    { says: 'a tablespoon, once weighed', food: weighedBeans, amount: 1, unit: 'tbsp', kcal: 9.3156618122 },
    { says: 'grams, whatever a cup weighs', food: weighedBeans, amount: 200, unit: 'g', kcal: 180 },
    { says: 'the can', food: weighedBeans, amount: 0.5, unit: 'package', kcal: 243 },
    { says: 'the serving of values per 100 ml', food: hummus, amount: 1, unit: 'serving:serving', kcal: 78 },
    { says: 'a cup of values per 100 ml', food: hummus, amount: 1, unit: 'cup', kcal: 615.1294149 },
    { says: 'grams of values per 100 ml', food: hummus, amount: 30, unit: 'g', kcal: null },
    { says: 'the tub, weighed in grams', food: hummus, amount: 1, unit: 'package', kcal: null },
    { says: 'grams of values per 100 ml, once weighed', food: weighedHummus, amount: 52, unit: 'g', kcal: 130 },
    { says: 'the tub, once weighed', food: weighedHummus, amount: 1, unit: 'package', kcal: 567.5 },
    { says: 'grams of a label per serving', food: bar, amount: 30, unit: 'g', kcal: 100 },
    { says: 'ml of a label per serving', food: bar, amount: 30, unit: 'ml', kcal: null }
  ]
