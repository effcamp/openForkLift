import { describe, expect, it } from 'vitest'
import {
  computeRecipe,
  gramsOf,
  importErrorText,
  ingredientOf,
  ingredientOfEntry,
  ingredientsOf,
  isLink,
  placeDraft,
  recipeBasis,
  recipeBody,
  startOf
} from './recipe.ts'
import type { Food, NutritionBasis, Recipe, RecipeDraft } from '@forklift/contract/food/types'

const oats: NutritionBasis = { basisUnit: 'g', nutrients: { energy: 380, protein: 13, fat: 7 } }
const milk: NutritionBasis = { basisUnit: 'ml', nutrients: { energy: 64, protein: 3.4, fat: 3.5 }, density: 1.03 }
const egg: NutritionBasis = {
  basisUnit: 'g',
  nutrients: { energy: 143, protein: 12.6 },
  servings: [{ id: 'p1', label: '1 large egg', quantity: 50, unit: 'g' }]
}
const bar: NutritionBasis = {
  basisUnit: 'serving',
  nutrients: { energy: 200 },
  servings: [{ id: 's', label: 'bar', quantity: 1, unit: 'serving' }]
}

const food = (p: Partial<Food>): Food => ({
  id: 'f',
  name: 'Oats',
  brand: null,
  source: 'usda',
  basisUnit: 'g',
  nutrients: { energy: 380 },
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ...p
})

describe('a recipe worked out from its ingredients', () => {
  it('sums the ingredients and splits them into portions', () => {
    const r = computeRecipe(
      [
        { basis: oats, amount: 200, unit: 'g' },
        { basis: milk, amount: 500, unit: 'ml' }
      ],
      4
    )
    if (!r || r === 'unit') throw new Error('no result')
    expect(r.total.energy).toBeCloseTo(760 + 320)
    expect(r.perServing.energy).toBeCloseTo(270)
    expect(r.rawWeightG).toBeCloseTo(200 + 515)
    expect(r.weightG).toBeCloseTo(715)
    expect(r.basis.basisUnit).toBe('g')
    expect(r.basis.servings![0]!.quantity).toBeCloseTo(715 / 4)
    expect(r.flags.energy).toBe('calculated')
  })
  it('uses the cooked weight for a portion when it is given', () => {
    const r = computeRecipe([{ basis: oats, amount: 100, unit: 'g' }], 2, 300)
    if (!r || r === 'unit') throw new Error('no result')
    expect(r.weightG).toBe(300)
    expect(r.basis.nutrients.energy).toBeCloseTo(380 / 3)
    expect(r.basis.servings![0]!.quantity).toBe(150)
  })
  it('marks a value some ingredient did not know as partial, never as zero', () => {
    const r = computeRecipe(
      [
        { basis: oats, amount: 100, unit: 'g' },
        { basis: egg, amount: 2, unit: 'serving:p1' }
      ],
      1
    )
    if (!r || r === 'unit') throw new Error('no result')
    expect(r.flags.fat).toBe('partial')
    expect(r.total.fat).toBeCloseTo(7)
    expect(r.flags.protein).toBe('calculated')
  })
  it('counts per portion when an ingredient cannot be weighed', () => {
    const r = computeRecipe(
      [
        { basis: oats, amount: 100, unit: 'g' },
        { basis: bar, amount: 1, unit: 'serving:s' }
      ],
      2
    )
    if (!r || r === 'unit') throw new Error('no result')
    expect(r.rawWeightG).toBeNull()
    expect(r.basis).toMatchObject({ basisUnit: 'serving', nutrients: { energy: 290 } })
  })
  it('leaves out ingredients without an amount, and says when a unit does not work', () => {
    expect(computeRecipe([{ basis: oats, amount: null, unit: 'g' }], 2)).toBeNull()
    expect(computeRecipe([{ basis: oats, amount: 100, unit: 'g' }], 0)).toBeNull()
    expect(computeRecipe([{ basis: oats, amount: 100, unit: 'ml' }], 2)).toBe('unit')
  })
  it('weighs liquids through their density and pieces through their portion', () => {
    expect(gramsOf(milk, 100, 'ml')).toBeCloseTo(103)
    expect(gramsOf({ ...milk, density: null }, 100, 'ml')).toBeNull()
    expect(gramsOf(egg, 2, 'serving:p1')).toBe(100)
  })
})

describe('a saved recipe in the diary', () => {
  const saved = {
    servings: 4,
    nutrition: {
      total: { energy: 1080 },
      perServing: { energy: 270, protein: 12 },
      flags: {},
      missing: {},
      rawWeightG: 715,
      weightG: 800
    }
  }
  it('logs per 100 g with a portion as its unit when its weight is known', () => {
    const b = recipeBasis(saved, 'portion')
    expect(b.basisUnit).toBe('g')
    expect(b.nutrients.energy).toBeCloseTo(135)
    expect(b.servings).toEqual([{ id: 'portion', label: 'portion', quantity: 200, unit: 'g' }])
  })
  it('logs per portion when it is not', () => {
    expect(recipeBasis({ ...saved, nutrition: { ...saved.nutrition, weightG: null } }, 'portion')).toMatchObject({
      basisUnit: 'serving',
      nutrients: { energy: 270 }
    })
  })
})

describe('the editor', () => {
  it('tells a link from a list', () => {
    expect(isLink(' https://example.com/pancakes ')).toBe(true)
    expect(isLink('200 g flour\n2 eggs')).toBe(false)
    expect(isLink('https://example.com/a and more')).toBe(false)
  })
  it('starts an ingredient at one piece or 100 g', () => {
    expect(startOf(egg)).toEqual({ amount: 1, unit: 'serving:p1' })
    expect(startOf({ ...egg, servings: [{ id: 'p1', label: '1 cup', quantity: 240, unit: 'g' }] })).toEqual({
      amount: 100,
      unit: 'g'
    })
    expect(ingredientOf(food({}), 'k', '2 cups oats')).toMatchObject({
      key: 'k',
      foodId: 'f',
      amount: 100,
      unit: 'g',
      line: '2 cups oats'
    })
  })
  it('places matched lines at their amount, without one that does not fit, and keeps the rest to find', () => {
    const d: RecipeDraft = {
      name: 'Porridge',
      servings: 2,
      url: null,
      ingredients: [
        { line: '80 g oats', query: 'oats', food: food({}), amount: 80, unit: 'g' },
        { line: '1 cup oats', query: 'oats', food: food({}), amount: 1, unit: 'cup' },
        { line: 'a pinch of saffron', query: 'saffron', food: null, amount: null, unit: 'g' }
      ]
    }
    let n = 0
    const r = placeDraft(d, () => 'k' + ++n)
    expect(r.placed.map(i => [i.key, i.amount, i.unit])).toEqual([
      ['k1', 80, 'g'],
      ['k2', null, 'g']
    ])
    expect(r.unplaced).toEqual([{ line: 'a pinch of saffron', query: 'saffron' }])
  })
  it('saves the ingredients with an amount, and the cooked weight only when given', () => {
    const ings = [ingredientOf(food({}), 'a'), { ...ingredientOf(food({ id: 'g' }), 'b'), amount: null }]
    expect(recipeBody(' Porridge ', 2, 0, ings)).toEqual({
      name: 'Porridge',
      servings: 2,
      cookedWeightG: null,
      ingredients: [{ foodId: 'f', amount: 100, unit: 'g' }]
    })
    expect(recipeBody('P', 2, 500, ings, 'https://example.com/p')).toMatchObject({
      cookedWeightG: 500,
      notes: 'https://example.com/p'
    })
  })
  it('reads a saved recipe back, without ingredients whose food is gone', () => {
    const r = {
      ingredients: [
        {
          id: 'i1',
          foodId: 'f',
          amount: 80,
          unit: 'g',
          name: 'Oats',
          brand: null,
          snapshot: { source: 'usda', basisUnit: 'g', nutrients: { energy: 380 } }
        },
        {
          id: 'i2',
          foodId: null,
          amount: 1,
          unit: 'g',
          name: 'Gone',
          brand: null,
          snapshot: { foodId: 'gone', source: 'user', basisUnit: 'g', nutrients: {} }
        }
      ]
    } as unknown as Recipe
    // one whose food was deleted too
    expect(ingredientsOf(r).map(i => [i.key, i.foodId, i.amount])).toEqual([
      ['i1', 'f', 80],
      ['i2', 'gone', 1]
    ])
  })
  it('says why an import did not work', () => {
    expect(importErrorText({ code: 'no_recipe' })).toMatch(/No recipe found/)
    expect(importErrorText({ code: 'fetch_failed', status: 502 })).toMatch(/Could not open that page/)
    expect(importErrorText({ code: 'bad_url', status: 400 })).toMatch(/Could not open that page/)
  })
})

describe('a food of the diary as an ingredient', () => {
  const logged = {
    foodId: 'f1',
    name: 'Egg',
    brand: null,
    amount: 3,
    unit: 'serving:p1',
    equivalentQuantity: 150,
    equivalentUnit: 'g',
    snapshot: { source: 'usda', ...egg }
  }
  it('keeps the amount that was logged', () => {
    expect(ingredientOfEntry(logged, 'k')).toMatchObject({ key: 'k', foodId: 'f1', amount: 3, unit: 'serving:p1' })
  })
  it('takes the weight of a portion the person named, which a recipe is not saved with', () => {
    const scoop = { id: 'u-1', label: 'My scoop', quantity: 32, unit: 'g' as const }
    for (const source of ['usda', 'pending']) {
      const snapshot = { ...logged.snapshot, source, servings: [scoop] }
      const own = {
        ...logged,
        amount: 2,
        unit: 'serving:u-1',
        equivalentQuantity: null,
        equivalentUnit: null,
        snapshot
      }
      expect(ingredientOfEntry(own, 'k')).toMatchObject({ amount: 64, unit: 'g' })
    }
  })
  it('takes the weight when the portion is not the food’s any more', () => {
    expect(ingredientOfEntry({ ...logged, unit: 'serving:gone' }, 'k')).toMatchObject({ amount: 150, unit: 'g' })
  })
  it('starts at the food’s own amount when nothing else fits', () => {
    const lost = { ...logged, unit: 'serving:gone', equivalentQuantity: null, equivalentUnit: null }
    expect(ingredientOfEntry(lost, 'k')).toMatchObject({ amount: 1, unit: 'serving:p1' })
  })
  it('keeps the amount of one waiting to be sent, also when its unit is not known here', () => {
    const waiting = { ...logged, equivalentQuantity: null, equivalentUnit: null }
    const unknown = { source: 'pending', basisUnit: 'serving' as const, nutrients: {}, servings: [] }
    const ing = ingredientOfEntry({ ...waiting, amount: 40, unit: 'g', snapshot: unknown }, 'k')
    expect(ing).toMatchObject({ amount: 40, unit: 'g' })
    // and is not saved with numbers it does not have
    expect(computeRecipe(ing ? [ing] : [], 1)).toBe('unit')
  })
  it('has nothing to add for a recipe or a quick entry', () => {
    expect(ingredientOfEntry({ ...logged, foodId: null }, 'k')).toBeNull()
  })
})
