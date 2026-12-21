// @vitest-environment happy-dom
// Two taps on a button that saves, faster than the server answers, save once: a new food, recipe or
// supplement would otherwise be there twice.
import { act, type ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CheckInState, StackItem, Supplement } from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, aRecipe, anEntry, id } from '../test/utils/food-fixtures.ts'
import { describeSheet } from '../components/DescribeSheet.tsx'
import FoodCheckIn from './FoodCheckIn.tsx'
import RecipeEdit from './RecipeEdit.tsx'
import SupplementEdit from './SupplementEdit.tsx'
import Supplements from './Supplements.tsx'

const FOOD = aFood(1, 'Oats')
const ZINC: Supplement = {
  id: id(2),
  ownerId: null,
  source: 'dsld',
  brand: null,
  name: 'Zinc',
  category: 'mineral',
  form: 'capsule',
  servingQuantity: 1,
  servingUnit: 'capsule',
  servingWeightG: null,
  barcode: null,
  license: '',
  attribution: '',
  sourceUrl: null,
  ingredients: []
}
const macros = { energy: 2200, protein: 150, carbohydrate: 230, fat: 65 }
const checkIn: CheckInState = {
  today: todayISO(),
  ready: true,
  due: true,
  paused: false,
  goalKg: null,
  training: null,
  estimate: { tdee: 2600, prior: 2500, confidence: 0.8, basis: null, points: [] },
  trendKg: 80,
  pace: { kgPerWeek: 0, reached: false },
  current: macros,
  proposal: { ...macros, raw: 2420, steady: false },
  missing: null,
  last: null,
  history: []
}
const inStack: StackItem = {
  id: id(3),
  supplementId: ZINC.id,
  schedule: null,
  snooze: null,
  favourite: false,
  countsTowardTotals: true,
  active: true,
  supplement: ZINC,
  today: { doses: [], intakeCount: 0 }
}

let answer: () => void
let s: ReturnType<typeof serveFood>
let stack: StackItem[]
const screen = foodScreen()

beforeEach(() => {
  stack = []
  const answered = new Promise<void>(r => {
    answer = r
  })
  const slowly =
    <T,>(a: T) =>
    async () => {
      await answered
      return a
    }
  s = serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.stack.list': () => ({ items: stack }),
    'food.stack.add': slowly({ item: { id: id(3) } }),
    'food.stack.update': slowly({ ok: true }),
    'food.stack.remove': slowly({ ok: true }),
    'food.intakes.list': () => ({ items: [] }),
    'food.intakes.take': slowly({ intake: { id: id(4) } }),
    'food.supplements.search': () => ({ items: [ZINC] }),
    'food.supplements.compounds': () => ({ items: [] }),
    'food.supplements.get': () => ({ supplement: ZINC }),
    'food.supplements.create': slowly({ supplement: ZINC }),
    'food.recipes.get': () => ({ recipe: aRecipe(9, 'Porridge', [[FOOD, 100]]) }),
    'food.recipes.update': slowly({ recipe: aRecipe(9, 'Porridge', [[FOOD, 100]]) }),
    'food.recipes.import': slowly({ name: 'Porridge', servings: 2, url: null, ingredients: [] }),
    'food.checkIn.get': () => checkIn,
    'food.checkIn.decide': slowly({ checkIn: { id: 'c1', date: todayISO(), tdee: 2600, status: 'accepted' } }),
    'food.foods.describe': () => ({ items: [{ line: 'oats', query: 'oats', food: FOOD, amount: 60, unit: 'g' }] }),
    'food.diary.add': slowly({ entry: anEntry(5, FOOD, 60) })
  })
})

/** Two taps in a row, before the server or a timer has had a turn. */
async function tapTwice(name: string | RegExp, nth = 0) {
  await screen.until(async () => expect((await screen.get(name, nth)).hasAttribute('disabled')).toBe(false))
  const el = await screen.get(name, nth)
  await act(async () => {
    el.click()
    el.click()
  })
  // and one more, once the screen has drawn itself again
  await act(async () => el.click())
}
const times = (path: string) => s.calls.filter(c => c.path === path).length
/** How often two quick taps on a control make this call, by the time it is answered. */
async function sent(path: string, name: string | RegExp, nth = 0): Promise<number> {
  await screen.get(name, nth)
  await tapTwice(name, nth)
  await screen.until(() => expect(times(path)).toBeGreaterThan(0))
  answer()
  await act(async () => new Promise(r => setTimeout(r, 50)))
  return times(path)
}
const SUPPLEMENTS: Record<string, ReactElement> = {
  '/food/supplements': <Supplements />,
  '/food/supplements/:id': <SupplementEdit />
}

it('a supplement joins the stack once', async () => {
  await screen.open('/food/supplements', SUPPLEMENTS)
  await screen.tap('Find a supplement')
  await screen.tap(/^Zinc/)
  expect(await sent('food.stack.add', 'Add to your supplements', 1)).toBe(1)
})

it.each([
  ['Take now', 'food.intakes.take'],
  ['Save', 'food.stack.update'],
  ['Remove from your supplements', 'food.stack.remove']
])('“%s” on a product is sent once', async (name, path) => {
  stack = [inStack]
  await screen.open('/food/supplements', SUPPLEMENTS)
  await screen.tap(/^Zinc/)
  expect(await sent(path, name)).toBe(1)
})

it('two buttons of a product tapped at once: the first one counts', async () => {
  stack = [inStack]
  await screen.open('/food/supplements', SUPPLEMENTS)
  await screen.tap(/^Zinc/)
  const [save, remove] = [await screen.get('Save'), await screen.get('Remove from your supplements')]
  await act(async () => {
    save.click()
    remove.click()
  })
  answer()
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect([times('food.stack.update'), times('food.stack.remove')]).toEqual([1, 0])
})

it('a new supplement is made once', async () => {
  await screen.open('/food/supplements/new', SUPPLEMENTS)
  await screen.type('Name', 'Zinc')
  await screen.type('Serving size', '1')
  await screen.type('Ingredient', 'Zinc')
  await screen.type('Amount', '10')
  expect(await sent('food.supplements.create', 'Save')).toBe(1)
})

it('a recipe is saved once', async () => {
  await screen.open(`/food/recipes/${id(9)}`, { '/food/recipes/:id': <RecipeEdit /> })
  expect(await sent('food.recipes.update', 'Save')).toBe(1)
})

it('a recipe’s page is read once', async () => {
  await screen.open('/food/recipes/new', { '/food/recipes/:id': <RecipeEdit /> })
  await screen.type('A link or a list of ingredients', 'https://example.com')
  expect(await sent('food.recipes.import', 'Read the page')).toBe(1)
})

it('the check-in is answered once', async () => {
  await screen.open('/food/checkin', { '/food/checkin': <FoodCheckIn /> })
  expect(await sent('food.checkIn.decide', 'Use the new targets')).toBe(1)
})

it('changed targets are sent once', async () => {
  await screen.open('/food/checkin', { '/food/checkin': <FoodCheckIn /> })
  await screen.tap('Edit')
  expect(await sent('food.checkIn.decide', 'Save')).toBe(1)
})

it('a described meal is logged once', async () => {
  await screen.open('/', {
    '/': (
      <button
        type="button"
        onClick={() => describeSheet({ date: '2026-12-20', meal: 'lunch', meals: [], onLogged: vi.fn<() => void>() })}
      >
        Open
      </button>
    )
  })
  await screen.tap('Open')
  await screen.type('Describe your meal', 'oats')
  await screen.tap('Find foods')
  expect(await sent('food.diary.add', /^Log 1 food/)).toBe(1)
})
