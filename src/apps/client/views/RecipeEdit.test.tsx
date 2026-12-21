// @vitest-environment happy-dom
// A recipe's ingredient comes the ways a diary entry does: from the foods of a day's meals at the
// amounts logged, from what was logged lately, and from a barcode, whose screen adds the product and
// comes back to the recipe as it was left. A meal's ⋯ makes a recipe of the meal itself, which can
// then take its foods' place. One written while adding to a meal starts empty and goes back to the
// list, where it is logged into that meal (#457).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/utils/food-server.ts'
import { _forgetDays } from '../lib/food-days.ts'
import { dayQuery, diaryChanged } from '../lib/food-queries.ts'
import { leaveRecipe } from '../lib/recipe-draft.ts'
import { queryClient } from '../lib/query.ts'
import { useFood } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { foodToLog, logAgain } from '../components/FoodLog.ts'
import Modals from '../components/Modals.tsx'
import FoodAdd from './FoodAdd.tsx'
import FoodBarcode from './FoodBarcode.tsx'
import OwnFood from './OwnFood.tsx'
import RecipeEdit from './RecipeEdit.tsx'
import type { Food } from '@forklift/contract/food/types'

const VEG = '22222222-2222-4222-8222-222222222222'
const OATS = '33333333-3333-4333-8333-333333333333'
const NOODLES = '44444444-4444-4444-8444-444444444444'
const PASTE = '55555555-5555-4555-8555-555555555555'
const BARCODE = '4006381333931'
const food = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  brand: null,
  source: 'off',
  basisUnit: 'g',
  nutrients: { energy: 40, protein: 2 },
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ...more
})
const entry = (id: string, name: string, more: object) => ({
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
})
let recipes: object[] = []
let lunch: object[] = []
const serve = () =>
  fakeServer({
    'food.diary.day': ({ date }: { date: string }) => ({
      date,
      meals: [
        {
          id: 'dinner',
          name: 'Dinner',
          subtotal: { totals: {} },
          entries: [
            entry('e1', 'Veggie mix', { foodId: VEG, brand: 'Valley', amount: 200, unit: 'g' }),
            entry('e2', 'Chicken noodles', { recipeId: 'r9', unit: 'serving:portion' })
          ]
        },
        { id: 'lunch', name: 'Lunch', subtotal: { totals: {} }, entries: lunch }
      ],
      drinks: { entries: [], ml: 0 },
      totals: {}
    }),
    'food.foods.recent': () => ({ items: [food(OATS, 'Oats')] }),
    'food.favourites.list': () => ({ items: [] }),
    'food.foods.barcode': () => ({
      status: 'found',
      origin: 'local',
      provider: null,
      food: food(NOODLES, 'Rice noodles')
    }),
    'food.foods.recentSearches': () => ({ items: [] }),
    'food.servings.list': () => ({ items: [] }),
    'food.recipes.create': ({ name, servings }: { name: string; servings: number }) => {
      recipes.push({
        id: 'r1',
        name,
        servings,
        cookedWeightG: null,
        notes: null,
        ingredients: [],
        nutrition: { total: {}, perServing: { energy: 100 }, flags: {}, missing: {}, rawWeightG: 200, weightG: 200 }
      })
      return { recipe: { id: 'r1' } }
    },
    'food.recipes.list': () => ({ items: recipes }),
    'food.diary.add': () => ({ entry: entry('e3', 'Oat bake', { recipeId: 'r1' }) }),
    'food.foods.create': () => ({ food: food(PASTE, 'Curry paste') })
  })

let s: ReturnType<typeof serve>
let host: HTMLElement
let root: Root
const Where = () => {
  const l = useLocation()
  const nav = useNavigate()
  return (
    <>
      <output>{l.pathname + l.search}</output>
      <button type="button" onClick={() => void nav(-1)}>
        Android back
      </button>
    </>
  )
}
const at = () => host.querySelector('output')?.textContent

/** The routes get the location handed to them, as in App.tsx: inside, the router calls every navigation a POP. */
const Screens = () => (
  <Routes location={useLocation()}>
    <Route path="/food/recipes/:id" element={<RecipeEdit />} />
    <Route path="/food/barcode" element={<FoodBarcode />} />
    <Route path="/food/barcode/:code" element={<FoodBarcode />} />
    <Route path="/food/foods/:id" element={<OwnFood />} />
    <Route path="/food/add" element={<FoodAdd />} />
    <Route path="/food/foods" element={<p>Recipes</p>} />
    <Route path="/food" element={<p>Diary</p>} />
  </Routes>
)

async function open(path = '/food/recipes/new?view=recipes') {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Screens />
          <Where />
          <Modals />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
}
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"], [role="checkbox"], [role="switch"]')].find(
    b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name
  )
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => new Promise(r => setTimeout(r, 10)))
    check()
  })
const tap = async (name: string) => {
  await until(() => expect(button(name)).toBeTruthy())
  await act(async () => button(name)?.click())
}
const amountOf = (name: string) => document.querySelector<HTMLInputElement>(`[aria-label="Amount of ${name}"]`)
async function type(el: HTMLInputElement | null, v: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v)
    el?.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const created = () => s.calls.find(c => c.path === 'food.recipes.create')?.input

beforeEach(() => {
  queryClient.clear()
  localStorage.clear()
  _forgetDays()
  useFood.setState({ outbox: [], refused: [] })
  recipes = []
  lunch = []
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

it('adds the foods of a logged meal at the amounts eaten; a recipe in it cannot be picked', async () => {
  await open()
  await type(document.querySelector('#rc-name'), 'Chicken noodles')
  await tap('Add an ingredient')
  await tap('From your diary')
  await until(() => expect(document.body.textContent).toContain('A recipe cannot go into another'))
  expect(button('Chicken noodles')).toBeUndefined() // no tick of its own
  await tap('All')
  await tap('Add 1 food')
  await until(() => expect(amountOf('Veggie mix')?.value).toBe('200'))
  await tap('Save')
  await until(() => expect(created()).toBeTruthy())
  expect(created()).toMatchObject({
    name: 'Chicken noodles',
    ingredients: [{ foodId: VEG, amount: 200, unit: 'g' }]
  })
})

it('adds a recent food', async () => {
  await open()
  await tap('Add an ingredient')
  await until(() => expect(document.querySelector('.food-picker-list')?.textContent).toContain('Oats'))
  await act(async () => document.querySelector<HTMLElement>('.food-picker-list .food-entry')?.click())
  await until(() => expect(amountOf('Oats')).toBeTruthy())
})

it('finds a product by its barcode and comes back to the recipe as it was left', async () => {
  await open()
  await type(document.querySelector('#rc-name'), 'Noodle bowl')
  await tap('Add an ingredient')
  await tap('Scan a barcode')
  // the web has no scanner: the barcode's screen takes the typed code, for this recipe
  await until(() => expect(at()).toBe('/food/barcode?for=%2Ffood%2Frecipes%2Fnew%3Fview%3Drecipes'))
  await type(document.querySelector('[aria-label="Type the barcode"]'), BARCODE)
  await tap('Look up')
  await tap('Add to the recipe')
  await until(() => expect(at()).toBe('/food/recipes/new?view=recipes'))
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Noodle bowl')
  expect(amountOf('Rice noodles')?.value).toBe('100')
  expect(localStorage.getItem('forklift.food.recipeDraft')).toBeNull()
  await tap('Save')
  await until(() => expect(created()).toMatchObject({ name: 'Noodle bowl', ingredients: [{ foodId: NOODLES }] }))
})

it('puts a food added from its label into the recipe that asked for it', async () => {
  // the recipe left for the photo's menu (Scan a label), which opens the new food's form
  leaveRecipe('/food/recipes/new?view=recipes', {
    name: 'Curry',
    servings: 2,
    cooked: null,
    from: null,
    ings: [],
    unplaced: []
  })
  await open('/food/foods/new?for=' + encodeURIComponent('/food/recipes/new?view=recipes'))
  await until(() => expect(document.querySelector('#of-name')).toBeTruthy())
  await type(document.querySelector('#of-name'), 'Curry paste')
  await type(document.querySelector('#of-energy'), '120')
  await tap('Add to your foods')
  await until(() => expect(at()).toBe('/food/recipes/new?view=recipes'))
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Curry')
  expect(amountOf('Curry paste')).toBeTruthy()
})

const FROM_MEAL = '/food/recipes/new?from=meal&meal=dinner&date=2026-12-18'

it('makes a recipe of a meal, and puts one portion of it in the meal instead of its foods', async () => {
  await open(FROM_MEAL)
  await until(() => expect(amountOf('Veggie mix')?.value).toBe('200'))
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Veggie mix')
  expect(document.querySelector<HTMLInputElement>('#rc-serv')?.value).toBe('1')
  expect(document.body.textContent).toContain('Left out: Chicken noodles.')
  await type(document.querySelector('#rc-name'), 'Veggie bowl')
  await tap('Put it in Dinner instead of its foods')
  await tap('Save and put it in Dinner')
  await until(() => expect(created()).toBeTruthy())
  expect(created()).toMatchObject({
    name: 'Veggie bowl',
    servings: 1,
    ingredients: [{ foodId: VEG, amount: 200, unit: 'g' }],
    replace: { date: '2026-12-18', mealSlot: 'dinner', entryIds: ['e1'] }
  })
  await until(() => expect(at()).toMatch(/^\/food(\?date=2026-12-18)?$/))
})

it('makes a recipe of a meal and leaves the meal as it was unless asked', async () => {
  await open(FROM_MEAL)
  await until(() => expect(amountOf('Veggie mix')).toBeTruthy())
  expect(button('Put it in Dinner instead of its foods')?.getAttribute('aria-checked')).toBe('false')
  await tap('Save')
  await until(() => expect(created()).toBeTruthy())
  expect(created()).not.toHaveProperty('replace')
})

it('cannot put the recipe in the meal once none of its foods is left in it', async () => {
  await open(FROM_MEAL)
  await until(() => expect(amountOf('Veggie mix')).toBeTruthy())
  await act(async () => button('Remove Veggie mix')?.click())
  await until(() => expect(button('Put it in Dinner instead of its foods')?.hasAttribute('disabled')).toBe(true))
})

const ADD_TO = (meal: string) => `/food/add?date=2026-12-18&meal=${meal}&view=recipes`
const NEW_IN = (meal: string) => `/food/recipes/new?date=2026-12-18&meal=${meal}&view=recipes`
/** New recipe on the list that adds to a meal, once the day is read. */
const newWhileAdding = async (meal: string) => {
  await open(ADD_TO(meal))
  await tap('New recipe')
  await until(() => expect(at()).toBe(NEW_IN(meal)))
}

it('writes a new recipe while adding to an empty meal, and logs it into that meal', async () => {
  await newWhileAdding('lunch')
  await until(() => expect(document.querySelector('#rc-name')).toBeTruthy())
  expect(document.body.textContent).not.toContain('Nothing in that meal')
  expect(document.body.textContent).not.toContain('Use the foods in')
  await type(document.querySelector('#rc-name'), 'Oat bake')
  await tap('Add an ingredient')
  // every way in there is
  for (const way of ['Scan a barcode', 'Scan a label', 'Recent', 'Favourites', 'From your diary'])
    expect(button(way)).toBeTruthy()
  await until(() => expect(document.querySelector('.food-picker-list .food-entry')).toBeTruthy())
  await act(async () => document.querySelector<HTMLElement>('.food-picker-list .food-entry')?.click())
  await tap('Save')
  await until(() => expect(at()).toBe(ADD_TO('lunch')))
  expect(created()).toMatchObject({ name: 'Oat bake', ingredients: [{ foodId: OATS }] })
  await tap('Log Oat bake, 1 portion')
  await until(() =>
    expect(s.calls.find(c => c.path === 'food.diary.add')?.input).toMatchObject({
      date: '2026-12-18',
      mealSlot: 'lunch',
      recipeId: 'r1'
    })
  )
})

it('goes back to the list, for that day and meal', async () => {
  await newWhileAdding('dinner')
  await tap('Recipes')
  await until(() => expect(at()).toBe(ADD_TO('dinner')))
})

it('keeps the day and the meal while a barcode is found', async () => {
  await newWhileAdding('lunch')
  await until(() => expect(document.querySelector('#rc-name')).toBeTruthy())
  await type(document.querySelector('#rc-name'), 'Noodle bowl')
  await tap('Add an ingredient')
  await tap('Scan a barcode')
  await type(document.querySelector('[aria-label="Type the barcode"]'), BARCODE)
  await tap('Look up')
  await tap('Add to the recipe')
  await until(() => expect(at()).toBe(NEW_IN('lunch')))
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Noodle bowl')
  expect(amountOf('Rice noodles')).toBeTruthy()
})

it('comes back from the barcode’s screen with Android’s back as it was left', async () => {
  await newWhileAdding('lunch')
  await until(() => expect(document.querySelector('#rc-name')).toBeTruthy())
  await type(document.querySelector('#rc-name'), 'Noodle bowl')
  await tap('Add an ingredient')
  await tap('Scan a barcode')
  await until(() => expect(at()).toContain('/food/barcode'))
  await tap('Android back')
  await until(() => expect(at()).toBe(NEW_IN('lunch')))
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Noodle bowl')
  expect(localStorage.getItem('forklift.food.recipeDraft')).toBeNull()
})

it('starts a new recipe empty when an earlier one was left behind', async () => {
  // a scan that was cancelled, and the recipe then given up
  leaveRecipe(NEW_IN('lunch'), { name: 'Given up', servings: 4, cooked: null, from: null, ings: [], unplaced: [] })
  await newWhileAdding('lunch')
  await until(() => expect(document.querySelector('#rc-name')).toBeTruthy())
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('')
  expect(document.querySelector<HTMLInputElement>('#rc-serv')?.value).toBe('2')
})

it('offers the meal’s foods as they are now, and keeps the portions that were set', async () => {
  await newWhileAdding('lunch')
  await until(() => expect(document.querySelector('#rc-name')).toBeTruthy())
  expect(document.body.textContent).not.toContain('Use the foods in')
  await type(document.querySelector('#rc-serv'), '3')
  await type(document.querySelector('#rc-serv'), '2')
  // logged from elsewhere while the form is open
  lunch = [entry('e5', 'Lentils', { foodId: OATS, mealSlot: 'lunch', amount: 80, unit: 'g' })]
  await act(async () => diaryChanged('2026-12-18'))
  await until(() => expect(document.body.textContent).toContain('Use the foods in Lunch'))
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('.food-add-ing')].find(b => b.textContent?.includes('Lunch'))?.click()
  )
  expect(amountOf('Lentils')?.value).toBe('80')
  expect(document.querySelector<HTMLInputElement>('#rc-serv')?.value).toBe('2')
})

it('starts empty while adding to a meal with foods, and offers to use them', async () => {
  await newWhileAdding('dinner')
  await until(() => expect(document.body.textContent).toContain('Use the foods in Dinner'))
  expect(amountOf('Veggie mix')).toBeNull()
  expect(button('Put it in Dinner instead of its foods')).toBeUndefined()
  await type(document.querySelector('#rc-name'), 'Veggie bowl')
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('.food-add-ing')].find(b => b.textContent?.includes('Dinner'))?.click()
  )
  expect(amountOf('Veggie mix')?.value).toBe('200')
  expect(document.querySelector<HTMLInputElement>('#rc-name')?.value).toBe('Veggie bowl')
  expect(document.querySelector<HTMLInputElement>('#rc-serv')?.value).toBe('1')
  await tap('Put it in Dinner instead of its foods')
  await tap('Save and put it in Dinner')
  // it is in the meal: the day shows it, there is nothing left to log
  await until(() => expect(at()).toMatch(/^\/food(\?date=2026-12-18)?$/))
  expect(created()).toMatchObject({ replace: { date: '2026-12-18', mealSlot: 'dinner', entryIds: ['e1'] } })
})

/** Logged for lunch without a connection: 40 g of oats and two slices of bread, both waiting to be sent. */
async function logOffline() {
  await queryClient.query(dayQuery('2026-12-18'))
  s.online = false
  const slices = { servings: [{ id: 'p1', label: '1 slice', quantity: 30, unit: 'g' }] }
  const into = { date: '2026-12-18', meal: 'lunch', meals: [{ id: 'lunch', name: 'Lunch' }] }
  for (const [f, last] of [
    [food(OATS, 'Oats'), { amount: 40, unit: 'g' }],
    [food(NOODLES, 'Bread', slices), { amount: 2, unit: 'serving:p1' }]
  ] as const)
    await logAgain(foodToLog({ ...f, last } as unknown as Food, 'recent'), into)
  expect(useFood.getState().outbox).toHaveLength(2)
}
const WAITING = [
  { foodId: OATS, amount: 40, unit: 'g' },
  { foodId: NOODLES, amount: 2, unit: 'serving:p1' }
]

it('makes a recipe of a meal still waiting to be sent, at the amounts logged (#460)', async () => {
  await logOffline()
  await open('/food/recipes/new?from=meal&meal=lunch&date=2026-12-18')
  await until(() => expect(amountOf('Oats')?.value).toBe('40'))
  expect(amountOf('Bread')?.value).toBe('2')
  expect(document.querySelector('.food-recipe-sum')?.textContent).toContain('40') // 100 g at 40 kcal
  s.online = true
  await tap('Save')
  await until(() => expect(created()).toMatchObject({ ingredients: WAITING }))
})

it('adds foods of the diary still waiting to be sent at the amounts logged (#460)', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 18, 12) })
  try {
    await logOffline()
    await open()
    await type(document.querySelector('#rc-name'), 'Toast')
    await tap('Add an ingredient')
    await tap('From your diary')
    await until(() => expect(document.querySelector('[aria-label="Lunch"]')?.textContent).toContain('2 × 1 slice'))
    await tap('Oats')
    await tap('Bread')
    await tap('Add 2 foods')
    await until(() => expect(amountOf('Oats')?.value).toBe('40'))
    expect(amountOf('Bread')?.value).toBe('2')
    s.online = true
    await tap('Save')
    await until(() => expect(created()).toMatchObject({ ingredients: WAITING }))
  } finally {
    vi.useRealTimers()
  }
})
