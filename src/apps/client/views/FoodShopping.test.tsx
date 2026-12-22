// @vitest-environment happy-dom
// The ticks of the shopping list stay on the phone until the days they were bought for are over.
import { expect, it } from 'vitest'
import { addDays } from '@forklift/core/time'
import { todayISO } from '@forklift/core/format'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { readTicks, tick } from '../lib/shopping-ticks.ts'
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

it('lets go of a tick once the last day it was for has come', () => {
  const to = addDays('2026-12-22', 3)
  tick({}, 'Oats|g', to)
  expect(readTicks('2026-12-24')).toEqual({ 'Oats|g': to })
  expect(readTicks('2026-12-25')).toEqual({})
})
