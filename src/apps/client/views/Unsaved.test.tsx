// @vitest-environment happy-dom
// Leaving a form with something typed in it asks first, from the back arrow, the tabs and Android's back
// alike; a form that was only looked at, or is saved, is left at once.
import { beforeEach, describe, expect, it } from 'vitest'
import type { ReactElement } from 'react'
import { aFood, aRecipe } from '../test/utils/food-fixtures.ts'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { leaveRecipe } from '../lib/recipe-draft.ts'
import { leave } from '../lib/unsaved.ts'
import FoodBarcode from './FoodBarcode.tsx'
import FoodTargets from './FoodTargets.tsx'
import OwnFood from './OwnFood.tsx'
import RecipeEdit from './RecipeEdit.tsx'
import SupplementEdit from './SupplementEdit.tsx'

const MASH = aFood(1, 'Mash', { source: 'user' })
const SOUP = aRecipe(2, 'Soup', [[MASH, 100]])
const info = { targets: { energy: 2000 }, base: { energy: 2000 }, training: false, history: [] }
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.foods.get': () => ({ food: MASH }),
    'food.foods.duplicates': () => ({ candidates: [] }),
    'food.recipes.get': () => ({ recipe: SOUP }),
    'food.recipes.update': () => ({ recipe: SOUP }),
    'food.supplements.compounds': () => ({ items: [] }),
    'food.targets.get': () => info,
    'food.targets.set': () => ({ ok: true })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
beforeEach(() => {
  s = serve()
})

const FOOD = '/food/foods/:id'
const RECIPE = '/food/recipes/:id'
const SUPPLEMENT = '/food/supplements/:id'
const FORMS: [
  name: string,
  at: string,
  route: string,
  View: () => ReactElement,
  field: string,
  out: string,
  to: string
][] = [
  ['a new food', '/food/foods/new', FOOD, OwnFood, 'Name', 'Your foods', '/food/add'],
  ['a food', `/food/foods/${MASH.id}`, FOOD, OwnFood, 'Name', 'Your foods', '/food/add'],
  ['a new recipe', '/food/recipes/new', RECIPE, RecipeEdit, 'Name', 'Recipes', '/food/add'],
  ['a recipe', `/food/recipes/${SOUP.id}`, RECIPE, RecipeEdit, 'Name', 'Recipes', '/food/add'],
  ['a pasted list', '/food/recipes/new', RECIPE, RecipeEdit, 'A link or a list of ingredients', 'Recipes', '/food/add'],
  ['a supplement', '/food/supplements/new', SUPPLEMENT, SupplementEdit, 'Name', 'Supplements', '/food/supplements'],
  ['the targets', '/food/targets', '/food/targets', FoodTargets, 'Energy (kcal)', 'Diary', '/food']
]

it.each(FORMS)('%s: left at once when only looked at', async (_, at, route, View, field, out, to) => {
  await screen.open(at, { [route]: <View /> })
  await screen.get(field)
  await screen.tap(out)
  await screen.until(() => expect(screen.at()).toContain(to))
  expect(screen.sheet()).toBeNull()
  expect(screen.at()).not.toBe(at)
})

it.each(FORMS)('%s: asks before what was typed is lost', async (_, at, route, View, field, out) => {
  await screen.open(at, { [route]: <View /> })
  await screen.type(field, '1234')
  await screen.tap(out)
  expect(screen.sheet()).toContain('Leave without saving?')
  await screen.tap('Keep editing')
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(screen.at()).toBe(at)
  expect((await screen.value(field)).replace(/\D/g, '')).toBe('1234')
  await screen.tap(out)
  await screen.tap('Leave')
  await screen.until(() => expect(screen.at()).not.toBe(at))
  // asked once: nothing is left to lose
  let went = false
  leave(() => (went = true))
  expect(went).toBe(true)
})

describe('a recipe that waits for the barcode or the label of an ingredient', () => {
  const NEW = '/food/recipes/new'
  const stew = { name: 'Stew', servings: 2, cooked: null, from: null, ings: [], unplaced: [] }
  const ROUTES = { '/food/barcode': <FoodBarcode />, [FOOD]: <OwnFood />, [RECIPE]: <RecipeEdit /> }
  const FINDS = ['/food/barcode', '/food/foods/new'].map(at => `${at}?for=${encodeURIComponent(NEW)}`)

  it.each(FINDS)('%s: asks before a tab loses what changed, and goes back to it without', async at => {
    leaveRecipe(NEW, stew, true)
    await screen.open(at, ROUTES)
    await screen.get('Recipe')
    let went = 0
    leave(() => went++)
    await screen.until(() => expect(screen.sheet()).toContain('Leave without saving?'))
    expect(went).toBe(0)
    await screen.tap('Keep editing')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    // Android's back is one step back as well
    leave(() => went++, true)
    expect(went).toBe(1)
    await screen.tap('Recipe')
    await screen.until(() => expect(screen.at()).toBe(NEW))
    expect(screen.sheet()).toBeNull()
    expect(await screen.value('Name')).toBe('Stew')
  })

  it.each(FINDS)('%s: a recipe only looked at is not asked about', async at => {
    leaveRecipe(NEW, stew)
    await screen.open(at, ROUTES)
    await screen.get('Recipe')
    let went = 0
    leave(() => went++)
    expect(went).toBe(1)
  })

  it('the form of the food itself still asks on the way back', async () => {
    leaveRecipe(NEW, stew, true)
    await screen.open(FINDS[1] ?? '', ROUTES)
    await screen.type('Name', 'Curry paste')
    await screen.tap('Recipe')
    expect(screen.sheet()).toContain('Leave without saving?')
  })
})

it('a form put back as it was, or saved, has nothing to lose', async () => {
  await screen.open(`/food/recipes/${SOUP.id}`, { [RECIPE]: <RecipeEdit /> })
  await screen.type('Name', 'Stew')
  await screen.type('Name', SOUP.name)
  let went = 0
  leave(() => went++)
  expect(went).toBe(1)
  await screen.type('Name', 'Stew')
  await screen.tap('Save')
  await screen.until(() => expect(screen.at()).toContain('/food/add'))
  expect(screen.sheet()).toBeNull()
  leave(() => went++)
  expect(went).toBe(2)
})

it('targets saved for a later day stay in the form, and are not asked about', async () => {
  await screen.open('/food/targets', { '/food/targets': <FoodTargets /> })
  await screen.type('Energy (kcal)', '2300')
  await screen.pick('From', '2099-01-01')
  await screen.tap('Save')
  await screen.until(() => expect(s.sent('food.targets.set')).toHaveLength(1))
  await screen.until(() => expect(screen.said()).toBe('Saved'))
  await screen.tap('Diary')
  await screen.until(() => expect(screen.at()).toBe('/food'))
  expect(screen.sheet()).toBeNull()
})
