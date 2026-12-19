// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addToDraft, backToRecipe, draftFor, editorPath, forgetDraft, leaveRecipe, recipeFor } from './recipe-draft.ts'
import type { Food } from '@forklift/contract/food/types'

const TO = '/food/recipes/new?view=recipes'
const draft = { name: 'Noodle bowl', servings: 2, cooked: null, from: null, ings: [], unplaced: [] }
const noodles = {
  id: 'f1',
  name: 'Rice noodles',
  brand: null,
  source: 'off',
  basisUnit: 'g',
  nutrients: { energy: 360 },
  servings: []
} as unknown as Food

beforeEach(() => localStorage.clear())
afterEach(() => vi.useRealTimers())

it('goes back to the editor with ?draft=1, and the editor drops it from its address', () => {
  expect(backToRecipe(TO)).toBe('/food/recipes/new?view=recipes&draft=1')
  expect(backToRecipe('/food/recipes/r1')).toBe('/food/recipes/r1?draft=1')
  expect(editorPath('/food/recipes/new', '?view=recipes&draft=1')).toBe(TO)
  expect(editorPath('/food/recipes/r1', '?draft=1')).toBe('/food/recipes/r1')
})

it('only finds an ingredient for a recipe, never for another address', () => {
  expect(recipeFor(new URLSearchParams({ for: TO }))).toBe(TO)
  expect(recipeFor(new URLSearchParams({ for: '/food/entry/e1?date=2026-12-18' }))).toBe(
    '/food/entry/e1?date=2026-12-18'
  )
  expect(recipeFor(new URLSearchParams({ for: 'https://example.com/food/recipes/x' }))).toBeNull()
  expect(recipeFor(new URLSearchParams({ for: '/settings' }))).toBeNull()
  expect(recipeFor(new URLSearchParams())).toBeNull()
})

it('keeps the form for its own editor, with the food found added', () => {
  leaveRecipe(TO, draft)
  expect(draftFor('/food/recipes/r1')).toBeNull()
  expect(addToDraft(TO, noodles)).toBe(true)
  const back = draftFor(TO)
  expect(back).toMatchObject({ name: 'Noodle bowl', servings: 2 })
  expect(back?.ings).toMatchObject([{ foodId: 'f1', name: 'Rice noodles', amount: 100, unit: 'g' }])
  forgetDraft()
  expect(draftFor(TO)).toBeNull()
  expect(addToDraft(TO, noodles)).toBe(false)
})

it('lets a draft from hours ago go', () => {
  vi.useFakeTimers({ now: new Date('2026-12-18T10:00:00Z') })
  leaveRecipe(TO, draft)
  vi.setSystemTime(new Date('2026-12-18T17:00:00Z'))
  expect(draftFor(TO)).toBeNull()
})

it('reads a broken draft as none', () => {
  localStorage.setItem('forklift.food.recipeDraft', JSON.stringify({ to: TO, at: Date.now(), name: 3 }))
  expect(draftFor(TO)).toBeNull()
})
