// @vitest-environment happy-dom
// A new recipe read from a page or a pasted list: what was found fills the form, a name given before
// stays, and a page that cannot be read says so and leaves the link.
import { beforeEach, expect, it } from 'vitest'
import type { RecipeBody } from '@forklift/contract/food/types'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, aRecipe, id } from '../test/utils/food-fixtures.ts'
import RecipeEdit from './RecipeEdit.tsx'

const BEANS = aFood(1, 'Beans')
const LINK = 'https://example.com/chili'
const SOURCE = 'A link or a list of ingredients'
/** Set to hold back what was read, as a slow page does. */
let slow: Promise<void> | null
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.recipes.import': async ({ url }: { url?: string }) => {
      await slow
      return {
        name: 'Chili',
        servings: 4,
        url: url ?? null,
        ingredients: [
          { line: '400 g beans', query: 'beans', food: BEANS, amount: 400, unit: 'g' },
          { line: 'a pinch of luck', query: 'luck', food: null, amount: null, unit: 'g' }
        ]
      }
    },
    'food.recipes.create': (b: RecipeBody) => ({ recipe: aRecipe(9, b.name, [[BEANS, 400]], { id: id(9) }) })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = () => screen.open('/food/recipes/new?view=recipes', { '/food/recipes/:id': <RecipeEdit /> })

beforeEach(() => {
  slow = null
  s = serve()
})

it('fills the form from a page, and is saved with where it came from', async () => {
  await open()
  await screen.type(SOURCE, LINK)
  await screen.tap('Read the page')
  await screen.until(() => expect(screen.said()).toBe('Found a food for 1 of 2 lines'))
  expect(s.sent('food.recipes.import')).toEqual([{ url: LINK }])
  expect(await screen.value('Name')).toBe('Chili')
  expect(await screen.value('Portions')).toBe('4')
  expect(await screen.value(SOURCE)).toBe('')
  expect(screen.has('Remove a pinch of luck')).toBe(true)
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('Recipe saved'))
  expect(s.sent('food.recipes.create')).toMatchObject([
    { name: 'Chili', servings: 4, ingredients: [{ foodId: BEANS.id, amount: 400, unit: 'g' }] }
  ])
  expect(JSON.stringify(s.sent('food.recipes.create'))).toContain(LINK)
})

it('keeps a name given before, and what was in the recipe already', async () => {
  await open()
  await screen.type('Name', 'My chili')
  for (let n = 0; n < 2; n++) {
    await screen.type(SOURCE, '400 g beans')
    await screen.tap('Match the list')
    await screen.until(async () => expect(await screen.value(SOURCE)).toBe(''))
  }
  expect(await screen.value('Name')).toBe('My chili')
  expect(s.sent('food.recipes.import')).toEqual([{ text: '400 g beans' }, { text: '400 g beans' }])
  await screen.get('Amount of Beans', 1)
})

it('keeps a name typed while the page is being read', async () => {
  let answer = () => {}
  slow = new Promise(r => {
    answer = r
  })
  await open()
  await screen.type(SOURCE, LINK)
  await screen.tap('Read the page')
  await screen.type('Name', 'My chili')
  answer()
  await screen.until(() => expect(screen.said()).toBe('Found a food for 1 of 2 lines'))
  expect(await screen.value('Name')).toBe('My chili')
  expect(await screen.value('Portions')).toBe('4')
})

it('a page that cannot be read says so until the link is changed', async () => {
  await open()
  await screen.type(SOURCE, LINK)
  s.fail('food.recipes.import', 422, 'fetch_failed')
  await screen.tap('Read the page')
  const said = 'Could not open that page. Paste the list of ingredients instead.'
  await screen.until(() => expect(screen.page()).toContain(said))
  expect(await screen.value(SOURCE)).toBe(LINK)
  expect(await screen.can('Read the page')).toBe(true)
  await screen.type(SOURCE, LINK + '2')
  expect(screen.page()).not.toContain(said)
})
