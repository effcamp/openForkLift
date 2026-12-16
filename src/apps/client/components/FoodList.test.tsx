// @vitest-environment happy-dom
// The food list over the real client: every part is a tap away, a row's + logs the portion it shows
// into the meal it was opened for, and the pencil opens the form with the way back in its address.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/utils/food-server.ts'
import { queryClient } from '../lib/query.ts'
import { useUI } from '../store/useUI.ts'
import FoodList from './FoodList.tsx'

const food = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  brand: null,
  source: 'usda',
  basisUnit: 'g',
  nutrients: { energy: 100, protein: 10 },
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ...more
})
const recipe = {
  id: 'r1',
  name: 'Mashed potatoes',
  servings: 4,
  cookedWeightG: null,
  notes: null,
  ingredients: [],
  nutrition: { total: {}, perServing: { energy: 210 }, flags: {}, missing: {}, rawWeightG: 800, weightG: 800 }
}
const savedMeal = {
  id: 'm1',
  name: 'Usual breakfast',
  items: [
    { name: 'Oats', foodId: 'f1', amount: 60, unit: 'g' },
    { name: 'Banana', foodId: 'f2', amount: 1, unit: 'serving' }
  ],
  totals: { totals: { energy: 466 }, flags: {}, missing: {}, count: 2 }
}
const serve = () =>
  fakeServer({
    'food.foods.recent': () => ({ items: [food('f1', 'Oats', { last: { amount: 60, unit: 'g' } })] }),
    'food.foods.recentSearches': () => ({ items: ['skyr'] }),
    'food.foods.search': ({ q, page }: { q: string; page: number }) => ({
      items: q ? [food('f9', 'Potato, raw')] : [food('f3', 'My whey')],
      page,
      hasMore: false
    }),
    'food.foods.sources': () => ({ sources: [] }),
    'food.favourites.list': () => ({ items: [food('f4', 'Yogurt')] }),
    'food.servings.list': () => ({ items: [] }),
    'food.recipes.list': () => ({ items: [recipe] }),
    'food.savedMeals.list': () => ({ items: [savedMeal] }),
    'food.savedMeals.log': () => ({
      entries: [
        { id: 'e1', date: '2026-12-15' },
        { id: 'e2', date: '2026-12-15' }
      ]
    }),
    'food.diary.add': () => ({ entry: { id: 'e1', date: '2026-12-15' } }),
    'food.diary.remove': () => ({ ok: true })
  })

let s: ReturnType<typeof serve>
let host: HTMLElement
let root: Root
const Where = () => {
  const l = useLocation()
  return <output>{l.pathname + l.search}</output>
}
const at = () => host.querySelector('output')?.textContent
const into = {
  date: '2026-12-15',
  meal: 'dinner',
  meals: [{ id: 'dinner', name: 'Dinner' }],
  done: vi.fn<() => void>()
}

async function open(path = '/food/add?meal=dinner') {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <FoodList into={into} />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
}
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)
const tap = (name: string) => act(async () => button(name)?.click())
// checked outside act: one that throws drops the updates it had waiting
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => new Promise(r => setTimeout(r, 10)))
    check()
  })
const shows = (name: string) => until(() => expect(button(name)).toBeTruthy())
/** What a procedure was sent, once it was called `n` times. */
const sent = async (path: string, n = 1) => {
  const calls = () => s.calls.filter(c => c.path === path).map(c => c.input)
  await until(() => expect(calls()).toHaveLength(n))
  return calls()
}

beforeEach(() => {
  queryClient.clear()
  localStorage.clear()
  s = serve()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('logs a recent food again at the portion of last time', async () => {
  await open()
  await shows('Log Oats, 60 g')
  await tap('Log Oats, 60 g')
  expect(await sent('food.diary.add')).toMatchObject([
    { date: '2026-12-15', mealSlot: 'dinner', foodId: 'f1', amount: 60, unit: 'g', sourceKind: 'recent' }
  ])
  expect(into.done).not.toHaveBeenCalled()
})

it('logs a favourite and a recipe with one tap on their chip and one on +', async () => {
  await open()
  await tap('Favourites')
  await shows('Log Yogurt, 100 g')
  await tap('Log Yogurt, 100 g')
  await tap('Recipes')
  await shows('Log Mashed potatoes, 1 portion')
  await tap('Log Mashed potatoes, 1 portion')
  expect(await sent('food.diary.add', 2)).toMatchObject([
    { foodId: 'f4', sourceKind: 'favourite' },
    { recipeId: 'r1', amount: 1, unit: 'serving:portion', sourceKind: 'recipe', mealSlot: 'dinner' }
  ])
})

it('logs a whole saved meal, with Undo for all of it', async () => {
  await open('/food/add?meal=dinner&view=meals')
  await shows('Log Usual breakfast, 2 foods')
  await tap('Log Usual breakfast, 2 foods')
  expect(await sent('food.savedMeals.log')).toMatchObject([{ id: 'm1', date: '2026-12-15', mealSlot: 'dinner' }])
  await until(() => expect(useUI.getState().toastMsg).toBe('Logged Usual breakfast · Dinner'))
  await act(async () => useUI.getState().toastAction?.run())
  expect(await sent('food.diary.remove', 2)).toEqual([{ id: 'e1' }, { id: 'e2' }])
})

it('finds recipes by name along with the catalogue', async () => {
  await open()
  const input = host.querySelector('input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'potato')
    input?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await shows('Log Mashed potatoes, 1 portion')
  await shows('Log Potato, raw, 100 g')
  expect(button('Recipes')).toBeUndefined()
})

it('opens a recipe’s form with the way back to the recipes', async () => {
  await open('/food/add?meal=dinner&view=recipes')
  await shows('Edit Mashed potatoes')
  await tap('Edit Mashed potatoes')
  expect(at()).toBe('/food/recipes/r1?meal=dinner&view=recipes')
})

it('keeps the part that is open in the address', async () => {
  await open()
  await tap('Your foods')
  await shows('Edit My whey')
  expect(at()).toBe('/food/add?meal=dinner&view=mine')
  await tap('Recent')
  expect(at()).toBe('/food/add?meal=dinner')
})

it('opens a saved meal’s form with the way back to the saved meals', async () => {
  await open('/food/add?meal=dinner&view=meals')
  await shows('Edit Usual breakfast')
  await tap('Edit Usual breakfast')
  expect(at()).toBe('/food/meals/m1?meal=dinner&view=meals')
})
