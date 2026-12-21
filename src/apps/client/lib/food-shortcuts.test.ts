import { describe, expect, it } from 'vitest'
import {
  byLastUse,
  describedItems,
  describedTotal,
  energyFromMacros,
  mostOften,
  namedLike,
  ownServingOf,
  proteinPer100kcal,
  quickNutrients,
  quickOf,
  tidySearches,
  usualIn,
  withOwnServings
} from './food-shortcuts.ts'
import { equivalentOf } from './food-amount.ts'
import type { Food, MyServing, NutritionBasis, Recipe } from '@forklift/contract/food/types'

const oats: NutritionBasis = {
  basisUnit: 'g',
  nutrients: { energy: 379, protein: 13 },
  servings: [{ id: 'p1', unit: 'g', label: '1 cup', quantity: 81 }]
}
const scoop: MyServing = { id: 'u-1', foodId: 'oats', label: 'my scoop', quantity: 32, unit: 'g' }
const other: MyServing = { id: 'u-2', foodId: 'rice', label: 'my bowl', quantity: 180, unit: 'g' }

const food = (id: string, p: Partial<Food> = {}): Food => ({
  id,
  name: id,
  brand: null,
  source: 'usda',
  basisUnit: 'g',
  nutrients: { energy: 100, protein: 10 },
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ...p
})

describe('namedLike', () => {
  const list = [{ name: 'Protein overnight oats' }, { name: 'Chicken fried rice' }]
  it('finds what has every word in its name, in any order and case', () => {
    expect(namedLike(list, 'OATS pro').map(x => x.name)).toEqual(['Protein overnight oats'])
    expect(namedLike(list, 'oats rice')).toEqual([])
    expect(namedLike(list, '  ')).toEqual([])
  })
})

describe('tidySearches', () => {
  it('keeps the newest of each search and drops the starts of longer ones', () => {
    expect(tidySearches(['chicken breast', 'chick', 'Skyr', 'skyr', 'ch', 'oats'])).toEqual([
      'chicken breast',
      'Skyr',
      'oats'
    ])
  })
  it('drops blanks and single letters, and keeps a few', () => {
    expect(tidySearches([' ', 'a', 'eggs', 'rice', 'milk', 'tuna', 'bread', 'beans', 'kiwi'], 4)).toEqual([
      'eggs',
      'rice',
      'milk',
      'tuna'
    ])
  })
})

describe('proteinPer100kcal', () => {
  it('reads grams of protein per 100 kcal', () => {
    expect(proteinPer100kcal({ energy: 120, protein: 24 })).toBe(20)
    expect(proteinPer100kcal({ energy: 379, protein: 13 })).toBe(3.4)
  })
  it('says nothing for an unknown protein or next to no energy', () => {
    expect(proteinPer100kcal({ energy: 120 })).toBeNull()
    expect(proteinPer100kcal({ energy: 2, protein: 0.5 })).toBeNull()
  })
})

describe('own portions', () => {
  it('adds this food’s own portions after its own, once', () => {
    const b = withOwnServings(oats, 'oats', [scoop, other])
    expect(b.servings!.map(s => s.id)).toEqual(['p1', 'u-1'])
    expect(withOwnServings(b, 'oats', [scoop]).servings).toHaveLength(2)
    expect(withOwnServings(oats, null, [scoop])).toBe(oats)
  })
  it('knows an amount in an own portion', () => {
    expect(ownServingOf('serving:u-1', [scoop])).toBe(scoop)
    expect(ownServingOf('serving:p1', [scoop])).toBeNull()
    expect(ownServingOf('g', [scoop])).toBeNull()
  })
  it('turns the amount into grams or millilitres to name it', () => {
    expect(equivalentOf(oats, 32, 'g')).toEqual({ quantity: 32, unit: 'g' })
    expect(equivalentOf(oats, 0.5, 'serving:p1')).toEqual({ quantity: 40.5, unit: 'g' })
    expect(
      equivalentOf(
        {
          basisUnit: 'serving',
          nutrients: {},
          servings: [{ id: 'c', unit: 'serving', label: '1 capsule', quantity: 1 }]
        },
        1,
        'serving:c'
      )
    ).toBeNull()
    expect(equivalentOf(oats, 0, 'g')).toBeNull()
  })
})

describe('quick entry', () => {
  it('works the energy out of all three macros when it was left empty', () => {
    expect(energyFromMacros({ energy: null, protein: 30, carbohydrate: 50, fat: 10 })).toBe(410)
    expect(quickNutrients({ energy: null, protein: 30, carbohydrate: 50, fat: 10 })).toEqual({
      protein: 30,
      carbohydrate: 50,
      fat: 10,
      energy: 410
    })
  })
  it('leaves a missing macro unknown rather than zero', () => {
    expect(energyFromMacros({ energy: null, protein: 30, carbohydrate: null, fat: 10 })).toBeNull()
    expect(quickNutrients({ energy: null, protein: 30, carbohydrate: null, fat: 10 })).toEqual({ protein: 30, fat: 10 })
  })
  it('keeps a typed energy as it is, and nothing typed is no entry', () => {
    expect(quickNutrients({ energy: 650, protein: 30, carbohydrate: 50, fat: 10 })).toEqual({
      energy: 650,
      protein: 30,
      carbohydrate: 50,
      fat: 10
    })
    expect(quickNutrients({ energy: null, protein: null, carbohydrate: null, fat: null })).toBeNull()
  })
})

describe('describe your meal', () => {
  const egg = food('egg', {
    nutrients: { energy: 143 },
    servings: [{ id: 'p9', unit: 'g', label: '1 large', quantity: 50 }]
  })
  const skyr = food('skyr', { nutrients: { energy: 63 } })
  const mystery = food('mystery', { nutrients: {} })
  const items = describedItems([
    { line: '2 eggs', query: 'eggs', food: egg, amount: 2, unit: 'serving:p9' },
    { line: 'skyr', query: 'skyr', food: skyr, amount: null, unit: 'g' },
    { line: 'unicorn steak', query: 'unicorn steak', food: null, amount: null, unit: 'g' },
    { line: '1 thing', query: 'thing', food: mystery, amount: 100, unit: 'g' }
  ])
  it('starts a food without an amount at its usual start, and leaves the unmatched unticked', () => {
    expect(items.map(i => [i.amount, i.unit, i.on])).toEqual([
      [2, 'serving:p9', true],
      [100, 'g', true],
      [null, 'g', false],
      [100, 'g', true]
    ])
  })
  it('adds up the ticked ones, at least when one does not say', () => {
    expect(describedTotal(items)).toMatchObject({ kcal: 206, atLeast: true })
    expect(describedTotal(items).chosen.map(i => i.line)).toEqual(['2 eggs', 'skyr', '1 thing'])
    expect(describedTotal(items.map(i => (i.line === '1 thing' ? { ...i, on: false } : i)))).toMatchObject({
      kcal: 206,
      atLeast: false
    })
  })
})

describe('quickOf', () => {
  it('starts a change from what was eaten, and keeps what the form does not show', () => {
    const entry = {
      name: 'Rolls',
      nutrients: { energy: 265.04, protein: 6, fibre: 2 },
      equivalentQuantity: 128,
      equivalentUnit: 'g' as const
    }
    expect(quickOf(entry)).toEqual({
      name: 'Rolls',
      values: { energy: 265, protein: 6, carbohydrate: null, fat: null },
      weightG: 128,
      rest: { fibre: 2 }
    })
    expect(quickOf({ ...entry, equivalentQuantity: null, equivalentUnit: null }).weightG).toBeNull()
  })
})

describe('byLastUse', () => {
  it('puts the recipes logged between the foods used, newest first', () => {
    const r = { id: 'r' } as Recipe
    const [a, b] = [food('a', { usedAt: 30 }), food('b', { usedAt: 10 })]
    expect(byLastUse({ items: [a, b], recipes: [{ id: 'r', usedAt: 20 }] }, [r], 'lunch')).toEqual([
      { food: a },
      { recipe: r },
      { food: b }
    ])
  })
  it('keeps the order of a server that does not say when', () => {
    const [a, b] = [food('a'), food('b')]
    expect(byLastUse({ items: [a, b] }, [], 'lunch')).toEqual([{ food: a }, { food: b }])
  })
})

describe('usualIn', () => {
  it('is a meal the food goes into at least one time in four', () => {
    const milk = food('milk', { meals: { breakfast: 6, snacks: 2, dinner: 1 } })
    expect(usualIn(milk, 'breakfast')).toBe(true)
    expect(usualIn(milk, 'snacks')).toBe(false)
    expect(usualIn(food('tea', { meals: { breakfast: 3, dinner: 1 } }), 'dinner')).toBe(true)
  })
  it('goes by the meal of last time when it was not counted', () => {
    const last = { amount: 1, unit: 'g', mealSlot: 'lunch' }
    expect(usualIn(food('a', { last }), 'lunch')).toBe(true)
    expect(usualIn(food('a', { last, meals: {} }), 'dinner')).toBe(false)
    expect(usualIn(food('salt', { last: null, meals: {} }), 'lunch')).toBe(false) // only in a recipe
  })
})

describe('the order for a meal', () => {
  const oats = food('oats', { usedAt: 10, meals: { breakfast: 5 } })
  const rice = food('rice', { usedAt: 30, meals: { dinner: 2 } })
  const salt = food('salt', { usedAt: 25, last: null, meals: {} })
  const milk = food('milk', { usedAt: 5, meals: { breakfast: 3, dinner: 3 } })
  const curry = { id: 'curry' } as Recipe
  const recent = (meal: string) =>
    byLastUse(
      { items: [rice, salt, oats, milk], recipes: [{ id: 'curry', usedAt: 20, meals: { lunch: 1 } }] },
      [curry],
      meal
    ).map(x => ('recipe' in x ? x.recipe : x.food).id)
  it('has the usual ones of the meal first in Recent, and everything still there', () => {
    expect(recent('breakfast')).toEqual(['oats', 'milk', 'rice', 'salt', 'curry'])
    expect(recent('lunch')).toEqual(['curry', 'rice', 'salt', 'oats', 'milk'])
    expect(recent('dinner')).toEqual(['rice', 'milk', 'salt', 'curry', 'oats'])
    expect(recent('snacks')).toEqual(['rice', 'salt', 'curry', 'oats', 'milk'])
  })
  it('has the meal’s own list first in Most often, each food once with the count it came with', () => {
    const all = [food('rice', { times: 9, meals: { dinner: 9 } }), { ...milk, times: 6 }, { ...oats, times: 5 }]
    const inMeal = [
      { ...milk, times: 3 },
      { ...food('kiwi'), times: 2 }
    ]
    const shown = (l: Food[]) => l.map(f => [f.id, f.times])
    expect(shown(mostOften(all, inMeal, 'breakfast'))).toEqual([
      ['milk', 3],
      ['kiwi', 2],
      ['oats', 5],
      ['rice', 9]
    ])
    expect(shown(mostOften(all, [], 'breakfast'))).toEqual([
      ['milk', 6],
      ['oats', 5],
      ['rice', 9]
    ])
  })
})
