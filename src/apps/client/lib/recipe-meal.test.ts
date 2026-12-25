import { expect, it } from 'vitest'
import { recipeOfMeal, replacedEntries } from './recipe-meal.ts'
import type { Names } from './food-names.ts'
import type { DiaryEntry } from '@forklift/contract/food/types'

const entry = (id: string, name: string, more: Partial<DiaryEntry> = {}) =>
  ({
    id,
    date: '2026-12-18',
    mealSlot: 'dinner',
    position: 0,
    foodId: null,
    recipeId: null,
    name,
    brand: null,
    amount: 1,
    unit: 'serving',
    equivalentQuantity: null,
    equivalentUnit: null,
    nutrients: { energy: 100 },
    nutrientFlags: {},
    snapshot: { source: 'off', basisUnit: 'g', nutrients: { energy: 40 } },
    ...more
  }) as unknown as DiaryEntry

const none: Names = new Map()
const rice = entry('e1', 'Rice', { foodId: 'f1', amount: 150, unit: 'g', nutrients: { energy: 190 } })
const chicken = entry('e2', 'Chicken', { foodId: 'f2', amount: 120, unit: 'g', nutrients: { energy: 240 } })
const quick = entry('e3', 'Sauce', { nutrients: { energy: 900 } })
const curry = entry('e4', 'Curry', { recipeId: 'r1', unit: 'serving:portion' })

it('makes one portion of the meal, named after its main food, leaving out what has no food', () => {
  const { draft, skipped } = recipeOfMeal([rice, quick, chicken, curry], none)
  expect(draft).toMatchObject({ name: 'Chicken', servings: 1, cooked: null })
  expect(draft.ings.map(i => [i.key, i.foodId, i.amount, i.unit])).toEqual([
    ['e1', 'f1', 150, 'g'],
    ['e2', 'f2', 120, 'g']
  ])
  expect(skipped.map(e => e.name)).toEqual(['Sauce', 'Curry'])
})

it('is named by what this person calls the food, while the ingredient keeps its real name', () => {
  const own: Names = new Map([['f2', { names: ['pollo'], name: 'Chicken', brand: null }]])
  const { draft } = recipeOfMeal([rice, chicken], own)
  expect(draft.name).toBe('pollo')
  expect(draft.ings.map(i => i.name)).toEqual(['Rice', 'Chicken'])
})

it('has no name when nothing in the meal can be an ingredient', () => {
  expect(recipeOfMeal([quick], none).draft).toMatchObject({ name: '', ings: [] })
})

it('replaces only the entries whose ingredient is still there with an amount', () => {
  const { draft } = recipeOfMeal([rice, chicken, quick], none)
  const ings = draft.ings.map(i => (i.key === 'e2' ? { ...i, amount: null } : i))
  expect(replacedEntries(ings, [rice, chicken, quick])?.map(e => e.id)).toEqual(['e1'])
  expect(replacedEntries([...ings, { key: 'other', amount: 50 }], [rice, chicken])?.map(e => e.id)).toEqual(['e1'])
})

it('cannot replace an entry still waiting to be sent', () => {
  const waiting = entry('pending:k1', 'Oats', { foodId: 'f3', amount: 40, unit: 'g' })
  const { draft } = recipeOfMeal([rice, waiting], none)
  expect(replacedEntries(draft.ings, [rice, waiting])).toBeNull()
})
