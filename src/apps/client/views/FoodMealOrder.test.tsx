// @vitest-environment happy-dom
// "Recent" and "Most often" for the meal a food goes into (issue #456): its usual foods first, the rest
// after them, and nothing that moves while the list is looked at. The rules are tested in
// lib/food-shortcuts.test.ts and lib/food-day.test.ts.
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { instantAt } from '@forklift/core/time'
import type { Food } from '@forklift/contract/food/types'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aDay, aFood } from '../test/utils/food-fixtures.ts'
import { trpc, queryClient } from '../lib/query.ts'
import { WAIT_MS } from '../lib/use-held-order.ts'
import FoodAdd from './FoodAdd.tsx'
import Foods from './Foods.tsx'

const TODAY = '2026-12-21'
const RICE = aFood(1, 'Rice', { times: 9, meals: { dinner: 9 } })
const SOUP = aFood(2, 'Soup', { times: 6, meals: { lunch: 6 } })
const OATS = aFood(3, 'Oats', { times: 5, meals: { breakfast: 5 } })
const KIWI = aFood(4, 'Kiwi', { times: 2, meals: { breakfast: 2 } })
let recent: Food[]

let s: ReturnType<typeof serveFood>
const screen = foodScreen()
const open = (path: string) => screen.open(path, { '/food/add': <FoodAdd />, '/food/foods': <Foods /> })
const clock = (time: string, day = TODAY) => vi.setSystemTime(instantAt(day, time))
const rows = () => [...document.querySelectorAll('.food-row-quick .lrow-t')].map(e => e.textContent)
const settle = () => act(async () => new Promise(r => setTimeout(r, WAIT_MS + 100)))
const shown = (hidden: boolean) =>
  act(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible')
    })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock('11:59')
  recent = [RICE, SOUP, OATS]
  const none = () => ({ items: [] })
  s = serveFood({
    'food.diary.day': ({ date }: { date: string }) => {
      const day = aDay(date, [])
      const named = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks' }
      return { ...day, meals: Object.entries(named).map(([id, name]) => ({ ...day.meals[0], id, name })) }
    },
    'food.foods.recent': () => ({ items: recent }),
    'food.foods.frequent': ({ meal }: { meal?: string }) => ({
      items: meal === 'breakfast' ? [OATS, KIWI] : meal ? [] : [RICE, SOUP, OATS]
    }),
    'food.foods.recentSearches': none,
    'food.favourites.list': none,
    'food.servings.list': none
  })
})
afterEach(() => {
  Reflect.deleteProperty(document, 'hidden')
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

/** The server answers nothing from now on, until the function this returns is called. */
function slowServer(): () => void {
  let answer = () => {}
  const slow = new Promise<void>(r => (answer = r))
  const ask = globalThis.fetch
  vi.stubGlobal('fetch', async (...a: Parameters<typeof fetch>) => slow.then(() => ask(...a)))
  return () => answer()
}

it('goes by the meal it was opened for, and sorts again when another is picked', async () => {
  await open(`/food/add?date=${TODAY}&meal=dinner`)
  await screen.until(() => expect(rows()).toEqual(['Rice', 'Soup', 'Oats']))
  await screen.tap('Breakfast')
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup']))
  await settle()
  await screen.tap('Lunch')
  await screen.until(() => expect(rows()).toEqual(['Soup', 'Rice', 'Oats']))
})

it('starts on the meal of the time of day, and stays on it past 12:00', async () => {
  await open('/food/add')
  await screen.until(() => expect(screen.page()).toContain('Add to Breakfast'))
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup']))
  clock('12:01')
  await screen.tap('Favourites') // another part of the list, and back: the page is drawn again
  await screen.tap('Recent')
  expect(screen.page()).toContain('Add to Breakfast')
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup']))
  // back in the app after leaving it, it is lunch
  await shown(true)
  await shown(false)
  await screen.until(() => expect(screen.page()).toContain('Add to Lunch'))
  await screen.until(() => expect(rows()).toEqual(['Soup', 'Rice', 'Oats']))
})

it('does not let the clock choose on another day', async () => {
  clock('19:00')
  await open('/food/add?date=2026-12-20')
  await screen.until(() => expect(screen.page()).toContain('Add to Breakfast'))
})

it('has the meal’s own foods first in Most often, then the rest', async () => {
  await open(`/food/add?date=${TODAY}&meal=breakfast`)
  await screen.tap('Most often')
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Kiwi', 'Rice', 'Soup']))
  await screen.tap('Lunch')
  await screen.until(() => expect(rows()).toEqual(['Soup', 'Rice', 'Oats']))
})

it('only sorts Most often on the Foods tab, by the time of day', async () => {
  await open('/food/foods')
  await screen.tap('Most often')
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup']))
  expect(screen.page()).toContain('+ adds to Breakfast, today')
})

it('sorts what the phone has without a connection, and never takes it away', async () => {
  queryClient.setQueryData(trpc.food.foods.recent.queryKey(), { items: recent })
  queryClient.setQueryData(trpc.food.foods.frequent.queryKey({ today: TODAY }), { items: recent })
  s.online = false
  await open(`/food/add?date=${TODAY}&meal=lunch`)
  await screen.until(() => expect(rows()).toEqual(['Soup', 'Rice', 'Oats']))
  await screen.tap('Most often')
  await screen.until(() => expect(rows()).toEqual(['Soup', 'Rice', 'Oats']))
  await settle()
  await act(async () => void queryClient.refetchQueries(trpc.food.foods.frequent.pathFilter()))
  expect(rows()).toEqual(['Soup', 'Rice', 'Oats'])
})

it('shows what the phone has when the server is slow, and does not move it for the answer', async () => {
  const answer = slowServer()
  queryClient.setQueryData(trpc.food.foods.recent.queryKey(), { items: recent }, { updatedAt: 1 })
  recent = [KIWI, OATS, RICE, SOUP]
  await open(`/food/add?date=${TODAY}&meal=breakfast`)
  expect(rows()).toEqual([]) // nothing to tap yet that could move
  await settle()
  expect(rows()).toEqual(['Oats', 'Rice', 'Soup'])
  await act(async () => answer())
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup', 'Kiwi']))
})

it('keeps the rows where they are when later data arrives, until the app is opened again', async () => {
  await open(`/food/add?date=${TODAY}&meal=breakfast`)
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Rice', 'Soup']))
  recent = [KIWI, { ...SOUP, meals: { breakfast: 3 } }, OATS]
  await act(() => queryClient.invalidateQueries(trpc.food.foods.recent.queryFilter()))
  await screen.until(() => expect(rows()).toEqual(['Oats', 'Soup', 'Kiwi']))
  await shown(true)
  await settle()
  recent = [RICE, ...recent]
  await act(
    async () => void queryClient.invalidateQueries({ ...trpc.food.foods.recent.queryFilter(), refetchType: 'none' })
  )
  const answer = slowServer()
  await shown(false)
  expect(rows()).toEqual(['Oats', 'Soup', 'Kiwi']) // what was there stays until the answer
  await act(async () => answer())
  await screen.until(() => expect(rows()).toEqual(['Kiwi', 'Soup', 'Oats', 'Rice']))
})
