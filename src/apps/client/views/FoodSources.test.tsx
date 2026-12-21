// @vitest-environment happy-dom
// Good sources of a nutrient: a tapped food opens to be logged, as it is on the server now.
import { act } from 'react'
import { beforeEach, expect, it } from 'vitest'
import type { Food } from '@forklift/contract/food/types'
import { queryClient, trpc } from '../lib/query.ts'
import { ONCE } from '../lib/food-queries.ts'
import { OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aDay, aFood } from '../test/utils/food-fixtures.ts'
import { useUI } from '../store/useUI.ts'
import FoodSources from './FoodSources.tsx'

let lentils: Food
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.diary.day': ({ date }: { date: string }) => aDay(date, []),
    'food.analytics.sources': () => ({
      code: 'iron',
      unit: 'mg',
      reference: 8,
      mine: [],
      catalogue: [{ id: lentils.id, name: 'Lentils', source: 'usda', basisUnit: 'g', amount: 6.5, energy: 350 }]
    }),
    'food.foods.get': () => ({ food: lentils })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = () => screen.open('/food/nutrients/iron', { '/food/nutrients/:code': <FoodSources /> })

beforeEach(() => {
  lentils = aFood(1, 'Lentils')
  s = serve()
})

it('opens a food at the portion logged last, asked for each time', async () => {
  lentils = { ...lentils, last: { amount: 80, unit: 'g' } }
  await open()
  await screen.tap(/^Lentils/)
  await screen.until(async () => expect(await screen.value('Amount')).toBe('80'))
  act(() => useUI.getState().closeAll())
  // eaten again meanwhile, on another device
  lentils = { ...lentils, last: { amount: 120, unit: 'g' } }
  await screen.tap(/^Lentils/)
  await screen.until(async () => expect(await screen.value('Amount')).toBe('120'))
  // and not kept: a food's own form would start from it
  const form = trpc.food.foods.get.queryOptions({ id: lentils.id }, ONCE)
  await screen.until(() => expect(queryClient.getQueryData(form.queryKey)).toBeUndefined())
})

it('says when a food cannot be read, and asks again at the next tap', async () => {
  await open()
  await screen.get(/^Lentils/)
  s.online = false
  await screen.tap(/^Lentils/)
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  expect(screen.sheet()).toBeNull()
  s.online = true
  await screen.tap(/^Lentils/)
  await screen.until(() => expect(screen.sheet()).toContain('Lentils'))
})
