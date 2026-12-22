// @vitest-environment happy-dom
// "Describe your meal" as a person uses it: what was written is looked up, changed where it is wrong,
// and logged at once. What fails says so and leaves what was typed.
import { beforeEach, expect, it, vi } from 'vitest'
import { OFFLINE, BROKE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, anEntry } from '../test/utils/food-fixtures.ts'
import { useFood } from '../store/useFood.ts'
import { describeSheet } from './DescribeSheet.tsx'

const EGG = aFood(1, 'Egg')
const SKYR = aFood(2, 'Skyr')
const DAY = '2026-12-20'
const serve = () =>
  serveFood({
    'food.foods.describe': () => ({
      items: [
        { line: '2 eggs', query: 'eggs', food: EGG, amount: 120, unit: 'g' },
        { line: '200 g skyr', query: 'skyr', food: SKYR, amount: 200, unit: 'g' },
        { line: 'a thing', query: 'thing', food: null, amount: null, unit: 'g' }
      ]
    }),
    'food.diary.add': () => ({ entry: anEntry(9, EGG, 120) })
  })

let s: ReturnType<typeof serve>
const onLogged = vi.fn<(n: number, meal: string) => void>()
const screen = foodScreen()
const MEALS = [
  { id: 'lunch', name: 'Lunch' },
  { id: 'dinner', name: 'Dinner' }
]
async function open() {
  await screen.open('/', {
    '/': (
      <button type="button" onClick={() => describeSheet({ date: DAY, meal: 'lunch', meals: MEALS, onLogged })}>
        Open
      </button>
    )
  })
  await screen.tap('Open')
}
const logged = () => s.sent('food.diary.add')

beforeEach(() => {
  onLogged.mockClear()
  s = serve()
})

it('finds the foods, and logs the ticked ones as they were changed', async () => {
  await open()
  await screen.type('Describe your meal', ' 2 eggs, 200 g skyr and a thing ')
  await screen.tap('Find foods')
  await screen.until(() => expect(screen.sheet()).toContain('Nothing found for “a thing”'))
  expect(s.calls.filter(c => c.path === 'food.foods.describe').map(c => c.input)).toEqual([
    { text: '2 eggs, 200 g skyr and a thing' }
  ])
  await screen.type('Amount', '180', 1)
  await screen.tap('Dinner')
  await screen.tap(/^Log 2 foods/)
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(logged()).toEqual([
    { date: DAY, mealSlot: 'dinner', foodId: EGG.id, amount: 120, unit: 'g', sourceKind: 'search' },
    { date: DAY, mealSlot: 'dinner', foodId: SKYR.id, amount: 180, unit: 'g', sourceKind: 'search' }
  ])
  expect(onLogged.mock.calls).toEqual([[2, 'dinner']])
})

it('a food without an amount is marked, and logged once it has one', async () => {
  s = serveFood({
    'food.foods.describe': () => ({
      items: [
        { line: '2 eggs', query: 'eggs', food: EGG, amount: 120, unit: 'g' },
        { line: '2 cups skyr', query: 'skyr', food: SKYR, amount: null, unit: 'g' }
      ]
    }),
    'food.diary.add': () => ({ entry: anEntry(9, EGG, 120) })
  })
  await open()
  await screen.type('Describe your meal', '2 eggs, 2 cups skyr')
  await screen.tap('Find foods')
  await screen.get(/^Log 1 food\b/)
  expect(screen.sheet()).toContain('Set an amount')
  expect(await screen.value('Amount', 1)).toBe('')
  await screen.type('Amount', '400', 1)
  await screen.tap(/^Log 2 foods/)
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(logged().map(x => (x as { amount: number }).amount)).toEqual([120, 400])
})

it('a search that fails keeps the text, to look up again', async () => {
  await open()
  await screen.type('Describe your meal', '2 eggs')
  s.online = false
  await screen.tap('Find foods')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  expect(await screen.value('Describe your meal')).toBe('2 eggs')
  s.online = true
  await screen.tap('Find foods')
  await screen.get(/^Log 2 foods/)
})

it('a log that is refused keeps the list as it was changed', async () => {
  await open()
  await screen.type('Describe your meal', '2 eggs')
  await screen.tap('Find foods')
  await screen.type('Amount', '90')
  s.fail('food.diary.add', 500)
  await screen.tap(/^Log 2 foods/)
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  expect(await screen.value('Amount')).toBe('90')
  expect(onLogged).not.toHaveBeenCalled()
  s.fail('food.diary.add', null)
  await screen.tap(/^Log 2 foods/)
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(logged()).toHaveLength(2)
})

it('logs without a connection too: the foods wait on the phone', async () => {
  await open()
  await screen.type('Describe your meal', '2 eggs')
  await screen.tap('Find foods')
  await screen.get(/^Log 2 foods/)
  s.online = false
  await screen.tap(/^Log 2 foods/)
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(onLogged.mock.calls).toEqual([[2, 'lunch']])
  expect(useFood.getState().outbox).toHaveLength(2)
})
