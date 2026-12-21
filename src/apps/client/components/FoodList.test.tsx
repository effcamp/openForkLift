// @vitest-environment happy-dom
// The food list over the real client: every part is a tap away, a row's + logs the portion it shows
// into the meal it was opened for, and the sheet a tap opens has Edit, Duplicate and Delete behind ⋯ for
// what is one's own. Edit opens the form with the way back in its address.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/utils/food-server.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { useUI } from '../store/useUI.ts'
import FoodList from './FoodList.tsx'
import Modals from './Modals.tsx'
import type { Food } from '@forklift/contract/food/types'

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
const serve = (more: Parameters<typeof fakeServer>[0] = {}) =>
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
    'food.savedMeals.duplicate': () => ({ meal: { id: 'm2' } }),
    'food.recipes.create': () => ({ recipe: { ...recipe, id: 'r2' } }),
    'food.recipes.remove': () => ({ ok: true }),
    'food.foods.create': () => ({ food: food('f8', 'My whey (copy)') }),
    'food.diary.add': () => ({ entry: { id: 'e1', date: '2026-12-15' } }),
    'food.diary.remove': () => ({ ok: true }),
    ...more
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
          <Modals />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
}
// the sheets are drawn outside the list, at the end of the page
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].find(
    b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name
  )
const tap = (name: string) => act(async () => button(name)?.click())
// checked outside act: one that throws drops the updates it had waiting
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => new Promise(r => setTimeout(r, 10)))
    check()
  })
/** Opens a row's sheet, then one of the actions behind its ⋯. */
const more = async (row: string, action: string) => {
  const entry = () => [...host.querySelectorAll<HTMLElement>('.food-entry')].find(b => b.textContent?.includes(row))
  await until(() => expect(entry()).toBeTruthy())
  await act(async () => entry()?.click())
  await shows(`More for ${row}`)
  await tap(`More for ${row}`)
  await shows(action)
  await tap(action)
}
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
  act(() => {
    for (const x of useUI.getState().sheets) useUI.getState().closeSheet(x.id)
    root.unmount()
  })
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

it('has the recipe logged lately among the recent foods, by when each was used', async () => {
  s = serve({
    'food.foods.recent': () => ({
      items: [food('f2', 'Veggie mix', { usedAt: 30, last: null }), food('f1', 'Oats', { usedAt: 10 })],
      recipes: [{ id: 'r1', usedAt: 20 }]
    })
  })
  await open()
  await shows('Log Mashed potatoes, 1 portion')
  const rows = [...host.querySelectorAll('.food-row-quick .lrow-t')].map(e => e.textContent)
  expect(rows).toEqual(['Veggie mix', 'Mashed potatoes', 'Oats'])
  // one only put in a recipe so far starts at its own portion
  await tap('Log Veggie mix, 100 g')
  await tap('Log Mashed potatoes, 1 portion')
  expect(await sent('food.diary.add', 2)).toMatchObject([
    { foodId: 'f2', amount: 100, unit: 'g', sourceKind: 'recent' },
    { recipeId: 'r1', amount: 1, unit: 'serving:portion', sourceKind: 'recipe' }
  ])
  await more('Mashed potatoes', 'Edit')
  await until(() => expect(at()).toBe('/food/recipes/r1?meal=dinner&view=recent'))
})

it('shows the recent foods it has at once, without waiting for the recipes', async () => {
  queryClient.setQueryData(trpc.food.foods.recent.queryKey(), { items: [food('f1', 'Oats') as Food], recipes: [] })
  s.online = false
  await open()
  expect(button('Log Oats, 100 g')).toBeTruthy()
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

it('has nothing but + beside a row', async () => {
  for (const view of ['recipes', 'meals', 'mine']) {
    await open('/food/add?meal=dinner&view=' + view)
    await until(() => expect(host.querySelector('.food-row-quick')).toBeTruthy())
    for (const row of host.querySelectorAll('.food-row-quick')) expect(row.querySelectorAll('button')).toHaveLength(2)
    act(() => root.unmount())
    root = createRoot(host)
  }
})

it('opens a recipe’s form with the way back to the recipes', async () => {
  await open('/food/add?meal=dinner&view=recipes')
  await more('Mashed potatoes', 'Edit')
  await until(() => expect(at()).toBe('/food/recipes/r1?meal=dinner&view=recipes'))
})

it('opens a saved meal’s form with the way back to the saved meals', async () => {
  await open('/food/add?meal=dinner&view=meals')
  await more('Usual breakfast', 'Edit')
  await until(() => expect(at()).toBe('/food/meals/m1?meal=dinner&view=meals'))
})

it('duplicates a recipe and offers to open the copy', async () => {
  await open('/food/add?meal=dinner&view=recipes')
  await more('Mashed potatoes', 'Duplicate')
  expect(await sent('food.recipes.create')).toMatchObject([{ name: 'Mashed potatoes (copy)', servings: 4 }])
  await until(() => expect(useUI.getState().toastMsg).toBe('Duplicated'))
  await act(async () => useUI.getState().toastAction?.run())
  expect(at()).toBe('/food/recipes/r2?meal=dinner&view=recipes')
})

it('duplicates a saved meal and a food of your own', async () => {
  await open('/food/add?meal=dinner&view=meals')
  await more('Usual breakfast', 'Duplicate')
  expect(await sent('food.savedMeals.duplicate')).toMatchObject([{ id: 'm1', name: 'Usual breakfast (copy)' }])
  await tap('Your foods')
  await more('My whey', 'Duplicate')
  expect(await sent('food.foods.create')).toMatchObject([{ name: 'My whey (copy)', barcode: null }])
})

it('asks before it deletes a recipe', async () => {
  await open('/food/add?meal=dinner&view=recipes')
  await more('Mashed potatoes', 'Delete')
  await until(() => expect(document.body.textContent).toContain('Delete this recipe?'))
  expect(s.calls.some(c => c.path === 'food.recipes.remove')).toBe(false)
  await tap('Delete')
  expect(await sent('food.recipes.remove')).toEqual([{ id: 'r1' }])
})

it('keeps the part that is open in the address', async () => {
  await open()
  await tap('Your foods')
  await shows('Log My whey, 100 g')
  expect(at()).toBe('/food/add?meal=dinner&view=mine')
  await tap('Recent')
  expect(at()).toBe('/food/add?meal=dinner')
})
