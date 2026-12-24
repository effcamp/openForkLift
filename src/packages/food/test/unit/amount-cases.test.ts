import { AMOUNT_CASES } from '@forklift/contract/food/amount-cases'
import { expect, it } from 'vitest'
import { canMeasure, nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'

// the app's own sum runs the same ones (src/apps/client/lib/food-amount.test.ts)
const kcalOf = (food: NutritionBasis, amount: number, unit: string) => (canMeasure(food, { amount, unit }) ? nutrientsFor(food, { amount, unit }).nutrients.energy : null)

it.each(AMOUNT_CASES)('works out $says', ({ food, amount, unit, kcal }) => {
  const got = kcalOf(food, amount, unit)
  expect(got && Number(got.toFixed(5))).toBe(kcal && Number(kcal.toFixed(5)))
})
