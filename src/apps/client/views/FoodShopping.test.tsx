// @vitest-environment happy-dom
// The ticks of the shopping list stay on the phone until the days they were bought for are over.
import { expect, it } from 'vitest'
import { addDays } from '@forklift/core/time'
import { todayISO } from '@forklift/core/format'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { queryClient } from '../lib/query.ts'
import { readTicks, tick, toBuy } from '../lib/shopping-ticks.ts'
import type { ShoppingItem } from '@forklift/contract/food/types'
import FoodShopping from './FoodShopping.tsx'

const screen = foodScreen()
const ROUTES = { '/food/shopping': <FoodShopping /> }

it('keeps a tick after the page was left', async () => {
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.diary.shopping': () => ({ items: [{ name: 'Oats', foodId: null, unit: 'g', quantity: 350, times: 5 }] })
  })
  const ticked = async () => (await screen.get(/^Oats/)).getAttribute('aria-pressed')
  await screen.open('/food/shopping', ROUTES)
  await screen.tap(/^Oats/)
  expect(await ticked()).toBe('true')
  await screen.open('/food', {})
  await screen.open('/food/shopping', ROUTES)
  expect(await ticked()).toBe('true')
  await screen.tap(/^Oats/)
  expect(readTicks(todayISO())).toEqual({})
})

const line = (quantity: number | null, times = 1, name = 'Oats', foodId: string | null = null): ShoppingItem => ({
  name,
  foodId,
  unit: quantity === null ? null : 'g',
  quantity,
  times
})

it('opens a ticked line again for what it grew by', async () => {
  let items = [line(350, 5), line(null, 2, 'Canteen')]
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.diary.shopping': () => ({ items })
  })
  const row = async (name: RegExp) => {
    const b = await screen.get(name)
    return [b.getAttribute('aria-pressed'), b.querySelector('.fnum-v')?.textContent]
  }
  const again = async (next: ShoppingItem[]) => {
    items = next
    await queryClient.invalidateQueries()
    await screen.open('/food', {})
    await screen.open('/food/shopping', ROUTES)
  }
  await screen.open('/food/shopping', ROUTES)
  await screen.tap(/^Oats/)
  await screen.tap(/^Canteen/)
  // less of it, or as much again, is bought
  await again([line(200, 3), line(null, 1, 'Canteen')])
  await screen.until(async () => expect(await row(/^Oats/)).toEqual(['true', '200 g']))
  await again([line(500, 7), line(null, 3, 'Canteen')])
  await screen.until(async () => expect(await row(/^Oats/)).toEqual(['false', '150 g']))
  expect(await row(/^Canteen/)).toEqual(['false', '1 ×'])
  await screen.tap(/^Oats/)
  expect(await row(/^Oats/)).toEqual(['true', '500 g'])
})

it('judges two foods of one name together, and shows each whole when they grew', () => {
  const both = [line(100, 1, 'Milk', 'a'), line(300, 1, 'Milk', 'b')] as [ShoppingItem, ShoppingItem]
  const ticks = tick({}, both[0], both, '2099-01-01')
  expect(both.map(i => toBuy(ticks, i, both))).toEqual([null, null])
  const more = [both[0], line(400, 2, 'Milk', 'b')]
  expect(more.map(i => toBuy(ticks, i, more))).toEqual(more)
})

it('keeps a tick of an earlier version, which knew no amount', () => {
  localStorage.setItem('forklift.food.shopping', JSON.stringify({ 'Oats|g': '2026-12-25' }))
  const ticks = readTicks('2026-12-24')
  expect(toBuy(ticks, line(900), [line(900)])).toBeNull()
  expect(tick(ticks, line(900), [line(900)], '2026-12-27')).toEqual({})
})

it('lets go of a tick once the last day it was for has come', () => {
  const to = addDays('2026-12-22', 3)
  tick({}, line(350, 5), [line(350, 5)], to)
  expect(readTicks('2026-12-24')).toEqual({ 'Oats|g': { to, quantity: 350, times: 5 } })
  expect(readTicks('2026-12-25')).toEqual({})
})
