// @vitest-environment happy-dom
// Water logged without a connection, on the diary and on Home: it counts at once, on a day this phone
// has read and on one it has not, goes away again with Undo or a delete, and counts once when it is sent.
import { act } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { todayISO } from '@forklift/core/format'
import type { DiaryEntry, NewEntry } from '@forklift/contract/food/types'
import FoodHome from '../components/FoodHome.tsx'
import { daysChanged } from '../lib/food-queries.ts'
import { flushOutbox, useFood } from '../store/useFood.ts'
import { OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aDay, aFood, anEntry } from '../test/utils/food-fixtures.ts'
import Food from './Food.tsx'

let entries: DiaryEntry[]
/** What the server does before it takes a drink. */
let first: (ml: number) => Promise<void>
const water = (n: number, e: Pick<NewEntry, 'date' | 'mealSlot' | 'amount'>) =>
  anEntry(n, aFood(1, 'Water', { basisUnit: 'ml', nutrients: { energy: 0 } }), e.amount, {
    date: e.date,
    mealSlot: e.mealSlot,
    unit: 'ml',
    equivalentUnit: 'ml'
  })
const serve = () =>
  serveFood({
    'food.diary.day': ({ date }: { date: string }) => aDay(date, entries),
    'food.diary.add': async (e: NewEntry) => {
      await first(e.amount)
      const entry = water(100 + entries.length, e)
      entries = [...entries, entry]
      return { entry }
    },
    'food.diary.remove': ({ id }: { id: string }) => {
      entries = entries.filter(e => e.id !== id)
      return { ok: true }
    },
    'food.targets.get': () => ({
      current: { energy: 2000, water: 2500 },
      base: null,
      day: { training: null, delta: 0 },
      history: []
    }),
    'food.savedMeals.list': () => ({ items: [] }),
    'food.stack.list': () => ({ items: [] }),
    'food.intakes.list': () => ({ items: [] }),
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const diaryScreen = () => screen.open('/food', { '/food': <Food /> })
/** In its place, as the address of a test does not change. */
const home = () => screen.open('/food', { '/food': <FoodHome /> })
const shows = (text: string) => screen.until(() => expect(screen.page()).toContain(text))

beforeEach(() => {
  first = async () => {}
  entries = [water(9, { date: todayISO(), mealSlot: 'drinks', amount: 250 })]
  s = serve()
})

it('counts on a day that was read, until it is taken back', async () => {
  await diaryScreen()
  await shows('Water250 / 2,500 ml')
  s.online = false
  await screen.tap('500 ml')
  await shows('Water750 / 2,500 ml')
  await shows('1,750 ml to go')
  await screen.tap('Undo')
  await shows('Water250 / 2,500 ml')
  await screen.tap(/^Drinks 1 food/)
  await screen.tap(/^Water250 ml/)
  await screen.tap('More for Water')
  await screen.tap('Delete')
  await shows('Water0 / 2,500 ml')
  expect(screen.has(/^Drinks/)).toBe(false)
  await screen.tap('Undo')
  await shows('Water250 / 2,500 ml')
})

it('counts once when it is sent, also while the day is read again', async () => {
  await diaryScreen()
  await shows('Water250 / 2,500 ml')
  s.online = false
  await screen.tap('500 ml')
  await shows('Water750 / 2,500 ml')
  const seen = new Set<string>()
  const watch = new MutationObserver(() => {
    seen.add(document.querySelector('.food-water .pbar-n')?.textContent ?? 'none')
  })
  watch.observe(document.body, { subtree: true, childList: true, characterData: true })
  s.online = true
  await flushOutbox()
  await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
  watch.disconnect()
  expect([...seen]).toEqual(['750 / 2,500 ml'])
  expect(s.sent('food.diary.add')).toHaveLength(1)
})

it('counts once in a day that is read while the next one is still being sent', async () => {
  await diaryScreen()
  await shows('Water250 / 2,500 ml')
  s.online = false
  await screen.tap('500 ml')
  await shows('Water750 / 2,500 ml')
  await screen.tap('250 ml')
  await shows('Water1,000 / 2,500 ml')
  let go = () => {}
  first = ml => (ml === 250 ? new Promise(r => (go = r)) : Promise.resolve())
  s.online = true
  const sending = flushOutbox()
  await screen.until(() => expect(entries).toHaveLength(2))
  const days = () => s.calls.filter(c => c.path === 'food.diary.day').length
  const before = days()
  await act(() => daysChanged())
  expect(days()).toBeGreaterThan(before)
  expect(screen.page()).toContain('Water1,000 / 2,500 ml')
  go()
  await sending
  await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
  expect(screen.page()).toContain('Water1,000 / 2,500 ml')
})

it('counts on Home', async () => {
  await diaryScreen()
  await shows('Water250 / 2,500 ml')
  s.online = false
  await screen.tap('500 ml')
  await shows('Water750 / 2,500 ml')
  await home()
  await shows('Food today')
  expect(screen.page()).toContain('Water750 / 2,500 ml')
})

it('counts on a day that was never read, on the diary and on Home, and says it is not all', async () => {
  s.online = false
  await diaryScreen()
  await shows(OFFLINE)
  expect(screen.page()).not.toContain('Water')
  await screen.tap('Food options')
  await screen.tap('Add a drink')
  await screen.tap('500 ml')
  await screen.tap('Log 500 ml')
  await shows('Water500 ml')
  await shows('Only what waits here to be sent.')
  await screen.get(/^Drinks 1 food/)
  expect(screen.page()).toContain(OFFLINE)
  expect(screen.page()).not.toContain('to go')
  expect(screen.page()).not.toContain('Energy')

  await home()
  await shows('Food todayOnly what waits here to be sentWater500 ml')

  s.online = true
  await screen.online()
  await shows('Water750 / 2,500 ml')
  await screen.until(() => expect(useFood.getState().outbox).toEqual([]))
  await diaryScreen()
  await shows('Water750 / 2,500 ml')
  expect(s.sent('food.diary.add')).toHaveLength(1)
})

it('is gone from a day that was never read once it is taken back', async () => {
  s.online = false
  await diaryScreen()
  await screen.tap('Food options')
  await screen.tap('Add a drink')
  await screen.tap('Log 250 ml')
  await shows('Water250 ml')
  await screen.tap('Undo')
  await screen.until(() => expect(screen.page()).not.toContain('Water'))
  await shows(OFFLINE)
})
