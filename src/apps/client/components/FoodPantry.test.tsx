// @vitest-environment happy-dom
// The pantry as a person uses it: in the food list, in a recipe's picker and in a food's sheet. Eating the
// last of something is one more tap, nothing asks a question, and what is used up can be found again.
import { beforeEach, expect, it } from 'vitest'
import { aDay, aFood, anEntry } from '../test/utils/food-fixtures.ts'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { useUI } from '../store/useUI.ts'
import { pantryServer } from '../test/utils/pantry-server.ts'
import { foodPickerSheet } from '../sheets/FoodPickerSheet.tsx'
import FoodList from './FoodList.tsx'
import FoodBarcode from '../views/FoodBarcode.tsx'
import OwnFood from '../views/OwnFood.tsx'
import type { Food } from '@forklift/contract/food/types'

const NOBODY = '4006381333931'
const DAY = '2026-12-15'
const into = { date: DAY, meal: 'lunch', meals: [{ id: 'lunch', name: 'Lunch' }] }
// a serving from the label, never logged: + offers that, not 100 g
const cookies = aFood(1, 'Oat cookies', {
  brand: 'Corner Bakery',
  source: 'off',
  barcode: '2001234510066',
  servings: [{ id: 's1', label: '3 cookies', quantity: 30, unit: 'g' }],
  defaultServingId: 's1',
  nutrients: { energy: 480 }
})
const oats = aFood(2, 'Rolled oats', { brand: 'Mill & Co' })
const rice = aFood(3, 'Rice')

let p: ReturnType<typeof pantryServer>
let s: ReturnType<typeof serveFood>
const start = (...inIt: (Food | string)[]) => {
  p = pantryServer([cookies, oats, rice], inIt)
  s = serveFood({
    ...p.procedures,
    'food.me.get': () => ({ user: { settings: {} } }),
    'food.foods.recent': () => ({ items: [rice] }),
    'food.foods.recentSearches': () => ({ items: [] }),
    'food.foods.sources': () => ({ sources: [] }),
    'food.foods.search': ({ page }: { page: number }) => ({
      items: [oats, aFood(7, 'Oat bran')],
      page,
      hasMore: false
    }),
    'food.foods.barcode': ({ code }: { code: string }) => ({ status: 'not_found', barcode: code, providerErrors: [] }),
    'food.foods.create': (b: { name: string; barcode: string }) => {
      const food = aFood(8, b.name, { barcode: b.barcode, source: 'user' })
      p.learn(food)
      return { food }
    },
    'food.favourites.list': () => ({ items: [] }),
    'food.servings.list': () => ({ items: [] }),
    'food.recipes.list': () => ({ items: [] }),
    'food.savedMeals.list': () => ({ items: [] }),
    'food.diary.day': ({ date }: { date: string }) => aDay(date, []),
    'food.diary.gaps': () => ({ gaps: [] }),
    'food.diary.add': (e: { amount: number; unit: string }) => ({
      entry: anEntry(50, cookies, e.amount, { unit: e.unit, date: DAY })
    }),
    'food.diary.remove': () => ({ ok: true })
  })
}
beforeEach(() => start(cookies, oats))
const screen = foodScreen()
const routes = {
  '/food/foods': <FoodList into={into} tab />,
  '/food/foods/:id': <OwnFood />,
  '/food/barcode': <FoodBarcode />,
  '/food/barcode/:code': <FoodBarcode />
}
const open = () => screen.open('/food/foods?view=pantry', routes)

it('a snack is one tap to log, at the serving of its label, and one more when it was the last', async () => {
  await open()
  await screen.tap('Log Oat cookies, 1 × 3 cookies')
  await screen.until(() => expect(screen.said()).toBe('Logged Oat cookies · Lunch'))
  expect(s.sent('food.diary.add')).toMatchObject([{ foodId: cookies.id, amount: 1, unit: 'serving:s1' }])
  expect(p.has()).toEqual(['Oat cookies', 'Rolled oats']) // logging does not take it out
  await screen.tap('Used up')
  await screen.until(() => expect(p.has()).toEqual(['(Oat cookies)', 'Rolled oats']))
  expect(screen.said()).toBe('Used up Oat cookies')
  await screen.tap('Undo')
  await screen.until(() => expect(p.has()).toEqual(['Oat cookies', 'Rolled oats']))
})

it('something that is not in the pantry is logged without the question', async () => {
  await screen.open('/food/foods', routes)
  await screen.tap(/^Log Rice/)
  await screen.until(() => expect(screen.said()).toBe('Logged Rice · Lunch'))
  expect(screen.has('Undo')).toBe(true)
  expect(screen.has('Used up')).toBe(false)
})

it('used up things are folded away at the end, and one tap puts one back', async () => {
  p.procedures['food.pantry.take']({ foodId: cookies.id })
  await open()
  await screen.get(/^Log Rolled oats/)
  expect(screen.page()).toContain('Used up (1)')
  expect(screen.page()).not.toContain('Oat cookies')
  await screen.tap('Used up (1)')
  await screen.tap('Put Oat cookies back in the pantry')
  await screen.until(() => expect(p.has()).toEqual(['Oat cookies', 'Rolled oats']))
  expect(screen.page()).not.toContain('Used up (')
})

it('a food goes in and out from its sheet', async () => {
  await screen.open('/food/foods', routes)
  await screen.tap(/^Rice/)
  await screen.tap('Add to pantry')
  await screen.until(() => expect(p.has()[0]).toBe('Rice'))
  await screen.tap('Used up')
  await screen.until(() => expect(p.has()).toContain('(Rice)'))
})

it('one put there by mistake is removed for good', async () => {
  await open()
  await screen.tap(/^Rolled oats/)
  await screen.tap('More for Rolled oats')
  await screen.tap('Remove from the pantry')
  await screen.until(() => expect(p.has()).not.toContain('Rolled oats'))
  await screen.tap('Undo')
  await screen.until(() => expect(p.has()[0]).toBe('Rolled oats'))
})

it('search shows what is at home first, and once', async () => {
  await open()
  await screen.type('Search foods', 'oat')
  await screen.until(() => expect(screen.page()).toContain('Oat bran'))
  const page = screen.page()
  expect(page.indexOf('In your pantry')).toBeLessThan(page.indexOf('Oat bran'))
  expect(page.match(/Rolled oats/g)).toHaveLength(1)
})

it('an unknown barcode is filled in from the pantry, and is that food from then on', async () => {
  start(NOBODY, oats)
  await open()
  await screen.tap(`Not known yet ${NOBODY} · Tap to fill it in`)
  await screen.until(() => expect(screen.at()).toBe(`/food/barcode/${NOBODY}?to=pantry&tab=foods`))
  await screen.tap('Add this product')
  await screen.type('Name', 'Ginger biscuits')
  await screen.type('Energy', '450')
  await screen.tap('Add to your foods')
  await screen.until(() => expect(screen.at()).toBe('/food/foods?view=pantry'))
  await screen.until(() => expect(screen.page()).toContain('Ginger biscuits'))
  await screen.until(() => expect(p.has()).toEqual(['Ginger biscuits', 'Rolled oats']))
  expect(useUI.getState().toastMsg).toBe('Put away Ginger biscuits')
})

it('an unknown barcode can be removed', async () => {
  start(NOBODY, oats)
  await open()
  await screen.tap(`Remove ${NOBODY} from the pantry`)
  await screen.until(() => expect(p.has()).toEqual(['Rolled oats']))
})

it('without a connection it goes in, says that it waits, and arrives later', async () => {
  await open()
  await screen.tap('Add by name')
  await screen.get(/^Rice/)
  s.online = false
  await screen.tap(/^Rice/)
  await screen.until(() => expect(screen.page()).toContain('RiceWaiting to send'))
  expect(p.has()).toEqual(['Oat cookies', 'Rolled oats'])
  s.online = true
  await screen.online()
  await screen.until(() => expect(p.has()).toEqual(['Rice', 'Oat cookies', 'Rolled oats']))
  await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
})

it('an ingredient is picked from the pantry', async () => {
  let picked: Food | undefined
  await screen.open('/food/foods', routes)
  foodPickerSheet(f => (picked = f))
  await screen.tap('Pantry')
  await screen.tap(/^Rolled oats/)
  expect(picked?.id).toBe(oats.id)
})
