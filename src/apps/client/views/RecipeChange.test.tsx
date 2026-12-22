// @vitest-environment happy-dom
// Changing a recipe that is there: what was not touched stays (its notes hold the page it came from),
// a save that fails keeps the form, and it is deleted only once that was answered. Making a new one is
// in RecipeEdit.test.tsx.
import { beforeEach, expect, it } from 'vitest'
import type { Recipe, RecipeBody } from '@forklift/contract/food/types'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, aRecipe, id } from '../test/utils/food-fixtures.ts'
import RecipeEdit from './RecipeEdit.tsx'

const BEANS = aFood(1, 'Beans')
const RICE = aFood(2, 'Rice', { nutrients: { energy: 360, protein: 7, carbohydrate: 79, fat: 1 } })
const TOFU = aFood(3, 'Tofu')

let recipe: Recipe | null
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.recipes.get': () => ({ recipe }),
    'food.recipes.update': ({ id: which, ...b }: RecipeBody & { id: string }) => {
      const foods = b.ingredients.map(({ foodId, amount }): [typeof BEANS, number] => [
        [BEANS, RICE, TOFU].find(f => f.id === foodId) ?? BEANS,
        amount
      ])
      // as the server: what is not sent is not kept
      recipe = {
        ...aRecipe(9, b.name, foods),
        id: which,
        servings: b.servings,
        cookedWeightG: b.cookedWeightG ?? null,
        notes: b.notes ?? null
      }
      return { recipe }
    },
    'food.recipes.remove': () => {
      recipe = null
      return { ok: true }
    },
    'food.foods.recent': () => ({ items: [TOFU] }),
    'food.foods.recentSearches': () => ({ items: [] }),
    'food.favourites.list': () => ({ items: [] })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const LIST = '/food/add?view=recipes'
const open = () => screen.open(`/food/recipes/${id(9)}?view=recipes`, { '/food/recipes/:id': <RecipeEdit /> })

beforeEach(() => {
  recipe = aRecipe(
    9,
    'Chili',
    [
      [BEANS, 400],
      [RICE, 200]
    ],
    { cookedWeightG: 1200, notes: 'https://example.com/chili' }
  )
  s = serve()
})

it('saves what was changed and keeps the rest, its notes too', async () => {
  await open()
  expect(await screen.value('Name')).toBe('Chili')
  await screen.type('Portions', '5')
  await screen.type('Amount of Beans', '450')
  await screen.tap('Remove Rice')
  await screen.tap('Add an ingredient')
  await screen.tap(/^Tofu/)
  await screen.type('Amount of Tofu', '250')
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('Saved'))
  expect(s.sent('food.recipes.update')).toEqual([
    {
      id: id(9),
      name: 'Chili',
      servings: 5,
      cookedWeightG: 1200,
      notes: 'https://example.com/chili',
      ingredients: [
        { foodId: BEANS.id, amount: 450, unit: 'g' },
        { foodId: TOFU.id, amount: 250, unit: 'g' }
      ]
    }
  ])
  expect(screen.at()).toBe(LIST)
})

it('keeps an ingredient whose food was deleted', async () => {
  const all = aRecipe(9, 'Chili', [
    [BEANS, 400],
    [RICE, 200]
  ])
  const ingredients = all.ingredients.map(i =>
    i.name === 'Rice' ? { ...i, foodId: null, snapshot: { ...i.snapshot, foodId: RICE.id } } : i
  )
  recipe = { ...all, ingredients }
  await open()
  await screen.until(() => expect(screen.page()).toContain('Whole recipe: 1,120 kcal'))
  await screen.type('Name', 'Chili sin carne')
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('Saved'))
  expect(s.sent('food.recipes.update')).toMatchObject([
    {
      name: 'Chili sin carne',
      ingredients: [
        { foodId: BEANS.id, amount: 400, unit: 'g' },
        { foodId: RICE.id, amount: 200, unit: 'g' }
      ]
    }
  ])
})

it('works out a portion while the amounts are typed', async () => {
  await open()
  // 400 g of beans at 100 kcal and 200 g of rice at 360, in 4 portions
  await screen.until(() => expect(screen.page()).toContain('Whole recipe: 1,120 kcal'))
  await screen.type('Amount of Rice', '100')
  await screen.until(() => expect(screen.page()).toContain('Whole recipe: 760 kcal'))
  await screen.type('Amount of Rice', '')
  expect(screen.page()).toContain('Set an amount')
  await screen.type('Portions', '')
  expect(await screen.can('Save')).toBe(false)
})

it('a save that fails keeps the form, to send again', async () => {
  await open()
  await screen.type('Name', 'Chili sin carne')
  await screen.type('Amount of Beans', '500')
  s.online = false
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  s.online = true
  s.fail('food.recipes.update', 500)
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  expect(await screen.value('Name')).toBe('Chili sin carne')
  expect(await screen.value('Amount of Beans')).toBe('500')
  expect(recipe?.name).toBe('Chili')
  s.fail('food.recipes.update', null)
  await screen.tap('Save')
  await screen.until(() => expect(screen.at()).toBe(LIST))
  expect(recipe).toMatchObject({ name: 'Chili sin carne', ingredients: [{ amount: 500 }, { amount: 200 }] })
})

it('is deleted after a question, and stays when that fails', async () => {
  await open()
  s.fail('food.recipes.remove', 500)
  await screen.tap('Delete')
  expect(screen.sheet()).toContain('Delete this recipe?')
  await screen.tap('Delete') // the question's
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  expect(await screen.value('Name')).toBe('Chili')
  s.fail('food.recipes.remove', null)
  await screen.tap('Delete')
  await screen.tap('Delete')
  await screen.until(() => expect(screen.at()).toBe(LIST))
  expect(recipe).toBeNull()
})
