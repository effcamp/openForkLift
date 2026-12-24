import { test, expect } from 'vitest'
import { notesOf } from '../recipe-tools.ts'

const recipe = (foodId, energy, more = {}) => ({
  cookedWeightG: null, total: { energy }, ingredients: [{ foodId, name: 'Oats', brand: null, amount: 100, unit: 'g', servings: [] }], ...more
})

test('a preview says what would change that nobody asked for', () => {
  const before = recipe('mine', 300)
  // The correction of a food was deleted, so the original goes in again with a new name alone.
  const drifted = { before, recipe: recipe('original', 350) }
  expect(notesOf(drifted, {}).notes).toEqual([expect.stringMatching(/a food in this recipe has changed/)])
  expect(notesOf({ before, recipe: recipe('mine', 350) }, {}).notes).toHaveLength(1)
  expect(notesOf({ before, recipe: recipe('mine', 300) }, {})).toEqual({})
  // Asked for, or new.
  expect(notesOf(drifted, { ingredients: [] })).toEqual({})
  expect(notesOf({ before: null, recipe: before }, {})).toEqual({})
})

test('new ingredients under an old cooked weight are pointed out', () => {
  const weighed = { before: recipe('a', 300, { cookedWeightG: 400 }), recipe: recipe('b', 350, { cookedWeightG: 400 }) }
  expect(notesOf(weighed, { ingredients: [] }).notes).toEqual([expect.stringMatching(/cooked_weight_g is still/)])
  expect(notesOf(weighed, { ingredients: [], cookedWeightG: 400 })).toEqual({})
})
