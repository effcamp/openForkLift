// An amount in words, in what its food can be measured in, or no amount: never a guess.
import { describe, expect, it } from 'vitest'
import { parseIngredientLine } from '@/lib/import/recipe'
import type { NutritionBasis } from '@/lib/nutrients/calc'
import { placeAmount } from '@/modules/foods/amount'

const food = (servings: [id: string, label: string, quantity: number][], more: Partial<NutritionBasis> = {}): NutritionBasis => ({
  basisUnit: 'g', nutrients: { energy: 100 }, density: null, servings: servings.map(([id, label, quantity]) => ({ id, label, quantity, unit: 'g' as const })), ...more,
})
const at = (line: string, f: NutritionBasis) => placeAmount(f, parseIngredientLine(line))

const CUMIN = food([['a', '1 tsp, whole', 2.1], ['b', '1 tbsp, whole', 6]])
const ONION = food([['a', '1 large', 150], ['b', '10 rings', 60], ['c', '250 ml slices', 121.5], ['d', '250 ml chopped', 169]])
const FLOUR = food([['a', '1 reference serving', 30]])
const SALMON = food([['a', '1 cup', 135], ['b', 'Guideline amount per sandwich', 32]], { density: 0.571 })

describe('placeAmount', () => {
  it('takes a spoon or a cup by the density, or by a portion that is one', () => {
    expect(at('1 cup salmon', SALMON)).toEqual({ amount: 1, unit: 'cup' })
    expect(at('½ tsp cumin', CUMIN)).toEqual({ amount: 0.5, unit: 'serving:a' })
    expect(at('1 cup chopped onion', ONION)).toEqual({ amount: 160, unit: 'g' })
    expect(at('1 cup onion, in slices', { ...ONION, servings: ONION.servings?.slice(0, 3) })).toEqual({ amount: 115, unit: 'g' })
  })
  it('counts in pieces, and in the portion the line names', () => {
    expect(at('2 onions', ONION)).toEqual({ amount: 2, unit: 'serving:a' })
    expect(at('2 slices of bread', food([['a', '1 loaf', 500], ['b', '1 slice (30 g)', 30]]))).toEqual({ amount: 2, unit: 'serving:b' })
    expect(at('1 scoop whey', food([['a', '3 scoop', 86]]))).toEqual({ amount: 0.33, unit: 'serving:a' })
    expect(at('2 cans cola', food([], { basisUnit: 'ml', packageQuantity: { quantity: 330, unit: 'ml' } }))).toEqual({ amount: 2, unit: 'package' })
    expect(at('1 burger', food([], { basisUnit: 'serving', servings: [{ id: 's', label: '1 serving', quantity: 1, unit: 'serving' }] }))).toEqual({ amount: 1, unit: 'serving:s' })
  })
  it('takes a part of a food for a whole one only when the line says so', () => {
    const AVOCADO = food([['a', '1 slice', 15], ['b', '1 small', 120], ['c', '1 medium', 150]])
    expect(at('1 avocado', AVOCADO)).toEqual({ amount: 1, unit: 'serving:c' })
    expect(at('1 small avocado', AVOCADO)).toEqual({ amount: 1, unit: 'serving:b' })
    expect(at('2 slices avocado', AVOCADO)).toEqual({ amount: 2, unit: 'serving:a' })
    expect(at('1 onion, sliced', food([['a', '1 slice', 15]]))).toBeNull()
    expect(at('1 tin shrimp', food([['a', '1 tiny shrimp', 5]]))).toBeNull()
  })
  it('gives no amount where it would have to guess', () => {
    expect(at('2 cups flour', FLOUR)).toBeNull()
    expect(at('a handful of almonds', FLOUR)).toBeNull()
    expect(at('2 flours', FLOUR)).toBeNull()
    expect(at('a pinch of cumin', CUMIN)).toBeNull()
    expect(at('2 salmon', SALMON)).toBeNull() // not 2 cups
    expect(at('salmon', SALMON)).toBeNull()
  })
})
