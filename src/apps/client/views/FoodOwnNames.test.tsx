// @vitest-environment happy-dom
// "You call it biscuits": from then on that is the name this person sees for the food, wherever it is named, with
// its real one beside it; without a connection too, and for nobody else.
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiaryEntry, Food as FoodItem, FoodNames } from '@forklift/contract/food/types'
import * as FoodLog from '../components/FoodLog.ts'
import { _forgetNames, keepNames, keptNames } from '../lib/food-names.ts'
import { CALLED_KEY, dropFood, foodOwner, setFoodOwner } from '../lib/food-waiting.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { flushNames, nameFood, namesNow } from '../store/useFoodNames.ts'
import { aDay, aFood, anEntry, aRecipe } from '../test/utils/food-fixtures.ts'
import { Refuse } from '../test/utils/food-server.ts'
import { foodScreen, serveFood, type Procedures } from '../test/utils/food-screen.tsx'
import Food from './Food.tsx'
import FoodAdd from './FoodAdd.tsx'
import FoodDetails from './FoodDetails.tsx'
import FoodShopping from './FoodShopping.tsx'
import RecipeEdit from './RecipeEdit.tsx'

// counts how often a row is drawn: each says its portion once
vi.mock('../components/FoodLog.ts', async whole => {
  const real = await whole<typeof FoodLog>()
  return { ...real, portionText: vi.fn<typeof real.portionText>(real.portionText) }
})

const DATE = '2026-12-15'
const COOKIES = aFood(1, 'Nutty cookies', { source: 'off', brand: 'Exemple' })
const OATS = aFood(2, 'Oats, rolled')
const called = (f: FoodItem, ...names: string[]): FoodNames => ({
  foodId: f.id,
  names,
  name: f.name,
  brand: f.brand
})

let entries: DiaryEntry[]
let kept: FoodNames[]
let s: ReturnType<typeof serveFood>
const serve = (more: Procedures = {}) =>
  serveFood({
    'food.diary.day': ({ date }: { date: string }) => aDay(date, entries),
    'food.targets.get': () => ({ current: null, base: null, day: { training: null, delta: 0 }, history: [] }),
    'food.foods.get': () => ({ food: COOKIES }),
    'food.foods.details': () => ({ note: null, pictures: [] }),
    'food.foods.recent': () => ({ items: [COOKIES, OATS] }),
    'food.foods.recentSearches': () => ({ items: [] }),
    'food.foods.search': ({ page }: { page: number }) => ({ items: [OATS, COOKIES], page, hasMore: false }),
    'food.pantry.list': () => ({ items: [] }),
    'food.favourites.list': () => ({ items: [] }),
    'food.recipes.list': () => ({ items: [] }),
    'food.servings.list': () => ({ items: [] }),
    'food.savedMeals.list': () => ({ items: [] }),
    'food.volumeWeights.list': () => ({ items: [] }),
    'food.stack.list': () => ({ items: [] }),
    'food.intakes.list': () => ({ items: [] }),
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.foodNames.list': () => ({ items: kept }),
    'food.foodNames.set': ({ foodId, names }: { foodId: string; names: string[] }) => {
      kept = names.length ? [called(foodId === OATS.id ? OATS : COOKIES, ...names)] : []
      return { names }
    },
    ...more
  })
const screen = foodScreen()
const open = (path: string) =>
  screen.open(path, {
    '/food': <Food />,
    '/food/add': <FoodAdd />,
    '/food/details/:id': <FoodDetails />,
    '/food/shopping': <FoodShopping />,
    '/food/recipes/:id': <RecipeEdit />
  })
/** The day with its lunch open, which starts as one line. */
const lunch = async () => {
  await open(`/food?date=${DATE}`)
  await screen.tap(/^Lunch \d food/)
}
/** What was asked together with the names, in one request. */
const besideNames = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([to]) => decodeURIComponent(String(to instanceof Request ? to.url : to)))
    .filter(url => url.includes('food.foodNames.list'))

beforeEach(() => {
  kept = []
  entries = [anEntry(11, COOKIES, 30)]
  s = serve()
})

describe('the diary', () => {
  it('names an entry of before by it at once, and by its real name again when it is taken away', async () => {
    await lunch()
    await screen.get(/Nutty cookies/)
    await act(async () => nameFood(COOKIES.id, ['biscuits', 'gallets'], []))
    await screen.get(/biscuits/)
    expect(screen.page()).not.toContain('Nutty cookies')
    expect(screen.page()).not.toContain('gallets')
    await act(async () => nameFood(COOKIES.id, [], ['biscuits', 'gallets']))
    await screen.get(/Nutty cookies/)
    expect(screen.page()).not.toContain('biscuits')
    // what was logged is not touched
    expect(s.calls.filter(c => /diary\.(add|update|remove)/.test(c.path))).toEqual([])
  })

  it('asks for them in one request with the day', async () => {
    await lunch()
    await screen.get(/Nutty cookies/)
    expect(besideNames()).toHaveLength(1)
    expect(besideNames()[0]).toContain('food.diary.day')
  })

  it('leaves what was typed as it was typed', async () => {
    kept = [called(COOKIES, 'biscuits')]
    entries = [anEntry(12, COOKIES, 30, { foodId: null, name: 'Nutty cookies' })]
    await lunch()
    await screen.until(() => expect(keptNames()).toHaveLength(1))
    await screen.get(/Nutty cookies/)
    expect(screen.page()).not.toContain('biscuits')
  })

  it('says the real names only of two that have the same one', async () => {
    kept = [called(COOKIES, 'snack'), called(OATS, 'snack')]
    entries = [anEntry(11, COOKIES, 30)]
    await lunch()
    await screen.get(/^snack/)
    expect(screen.page()).not.toContain('Nutty cookies')
    entries = [anEntry(11, COOKIES, 30), anEntry(12, OATS, 40)]
    await act(async () => queryClient.invalidateQueries(trpc.food.diary.pathFilter()))
    await screen.until(() => expect(screen.page()).toContain('Nutty cookies · 30 g'))
    expect(screen.page()).toContain('Oats, rolled · 40 g')
  })
})

describe('without a connection', () => {
  const restart = () => {
    queryClient.clear()
    _forgetNames()
    s = serve()
    s.fail('food.foodNames.list', 503)
  }
  it('knows them after a restart', async () => {
    kept = [called(COOKIES, 'biscuits')]
    await lunch()
    await screen.get(/biscuits/)
    await screen.open('/', {})
    restart()
    await lunch()
    await screen.get(/biscuits/)
    expect(screen.page()).not.toContain('Nutty cookies')
  })

  it('but not those of another account, which go with what that one leaves behind', async () => {
    const whose = foodOwner()
    keepNames([called(COOKIES, 'biscuits')])
    restart()
    act(() => setFoodOwner('https://food.example.com', 'someone-else', true))
    await lunch()
    await screen.get(/Nutty cookies/)
    expect(screen.page()).not.toContain('biscuits')
    // what was kept for the first one is removed
    await screen.open('/', {})
    dropFood(whose)
    _forgetNames()
    expect(keptNames(whose)).toEqual([])
  })

  it('goes along when the server has another address', () => {
    keepNames([called(COOKIES, 'biscuits')])
    setFoodOwner('https://new.example.com', 'u', true)
    expect(keptNames()).toMatchObject([{ names: ['biscuits'] }])
    expect(localStorage.getItem(CALLED_KEY)).toContain('new.example.com')
  })

  it('a new name that has reached the server stays, also when the list can’t be read after it', async () => {
    keepNames([called(COOKIES, 'biscuits')])
    kept = [called(COOKIES, 'biscuits')]
    let reads = 0
    s = serve({
      'food.foodNames.list': () => {
        if (++reads > 1) throw new Refuse(503)
        return { items: kept }
      }
    })
    nameFood(COOKIES.id, ['galletas'], ['biscuits'])
    await screen.until(() => expect(s.sent('food.foodNames.set')).toHaveLength(1))
    await flushNames()
    expect(namesNow().get(COOKIES.id)?.names).toEqual(['galletas'])
  })
})

it('recipes and the pantry show it, and the recipe is saved with nothing of it', async () => {
  kept = [called(COOKIES, 'biscuits')]
  const recipe = aRecipe(9, 'Cheesecake', [[COOKIES, 200]])
  s = serve({
    'food.recipes.get': () => ({ recipe }),
    'food.recipes.update': () => ({ recipe }),
    'food.pantry.list': () => ({
      items: [{ id: 'p1', barcode: null, addedAt: '2026-12-01T09:00:00.000Z', usedUpAt: null, food: COOKIES }]
    })
  })
  await open('/food/recipes/' + recipe.id)
  await screen.until(() => expect(screen.page()).toContain('biscuitsNutty cookies · Exemple'))
  await screen.type('Name', 'Cheesecake 2')
  await screen.tap('Save')
  await screen.until(() => expect(s.sent('food.recipes.update')).toHaveLength(1))
  expect(JSON.stringify(s.sent('food.recipes.update'))).not.toContain('biscuits')
})

describe('the search', () => {
  const search = async (words: string) => {
    await open(`/food/add?meal=lunch&date=${DATE}`)
    await screen.type('Search foods', words)
  }

  it('shows it with the real name beneath, and another of the names when that is what was typed', async () => {
    kept = [called(COOKIES, 'biscuits', 'gallets')]
    await search('biscuits')
    await screen.until(() => expect(screen.page()).toContain('biscuitsNutty cookies · Exemple'))
    expect(screen.page()).not.toContain('You call it')
    await screen.type('Search foods', 'gallets')
    await screen.until(() => expect(screen.page()).toContain('biscuitsYou call it “gallets” · Nutty cookies · Exemple'))
  })

  it('asks nothing more for it, and draws no row again for a letter', async () => {
    kept = [called(OATS, 'porridge')]
    await search('oat')
    await screen.get(/^porridge/)
    expect(besideNames()).toHaveLength(1)
    expect(besideNames()[0]).toContain('food.foods.recent')
    const input = (await screen.get('Search foods')) as HTMLInputElement
    vi.mocked(FoodLog.portionText).mockClear()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'oats')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input.value).toBe('oats')
    expect(FoodLog.portionText).not.toHaveBeenCalled()
  })

  it('goes on in the sheet and the message, and the entry is of the food itself', async () => {
    kept = [called(COOKIES, 'biscuits')]
    s = serve({ 'food.diary.add': () => ({ entry: anEntry(20, COOKIES, 100, { date: DATE }) }) })
    await open(`/food/add?meal=lunch&date=${DATE}`)
    await screen.tap(/^biscuits/)
    await screen.until(() => expect(screen.sheet()).toContain('biscuitsNutty cookies · Exemple'))
    await screen.type('Amount', '30')
    await screen.tap('Log')
    await screen.until(() => expect(screen.said()).toBe('Logged biscuits · Lunch'))
    expect(JSON.stringify(s.sent('food.diary.add'))).toContain(COOKIES.id)
    expect(JSON.stringify(s.sent('food.diary.add'))).not.toContain('biscuits')
  })
})

it('the food’s page has it as its title, with the real name and where it is from beneath', async () => {
  kept = [called(COOKIES, 'biscuits', 'gallets')]
  await open(`/food/details/${COOKIES.id}`)
  await screen.until(() => expect(document.querySelector('main h1')?.textContent).toBe('biscuits'))
  expect(screen.page()).toContain('Nutty cookies · Open Food Facts')
  expect(screen.page()).toContain('The first is the one shown, the others only help to find it. Only you see them.')
  await screen.type('You call it', 'galletas, biscuits')
  await screen.tap('Save names')
  await screen.until(() => expect(document.querySelector('main h1')?.textContent).toBe('galletas'))
  await screen.type('You call it', '')
  await screen.tap('Save names')
  await screen.until(() => expect(document.querySelector('main h1')?.textContent).toBe('Nutty cookies'))
})

it('the shopping list says both, and what is copied from it only the real name', async () => {
  kept = [called(COOKIES, 'biscuits')]
  const line = { name: COOKIES.name, foodId: COOKIES.id, unit: 'g', quantity: 90, times: 3 }
  s = serve({ 'food.diary.shopping': () => ({ items: [line] }) })
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText }, onLine: true })
  await open('/food/shopping')
  await screen.get(/^biscuitsNutty cookies/)
  await screen.tap('Copy')
  await screen.until(() => expect(writeText).toHaveBeenCalledOnce())
  expect(writeText.mock.calls[0]?.[0]).toContain('Nutty cookies')
  expect(writeText.mock.calls[0]?.[0]).not.toContain('biscuits')
})
