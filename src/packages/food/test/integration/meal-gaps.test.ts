import { afterAll, beforeAll, expect, it } from 'vitest'
import type { MealGap } from '@forklift/contract/food/types'
import { freshDb, run, signUp } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let bob: Awaited<ReturnType<typeof signUp>>
const TODAY = new Date().toISOString().slice(0, 10)
const day = (n: number) => new Date(Date.parse(TODAY + 'T12:00:00Z') - n * 86_400_000).toISOString().slice(0, 10)
const log = (n: number, mealSlot: string) =>
  run(bob, 'diary.add', { date: day(n), mealSlot, custom: { name: 'Food', nutrients: { energy: 800 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
const gaps = async () => ((await run(bob, 'diary.gaps', { from: day(7), to: day(1) })).json as { items: MealGap[] }).items
const needed = async () => ((await run(bob, 'checkIn.get', { date: TODAY })).json as { missing: { completeDays: number } }).missing.completeDays
const answer = (said: string | null) => run(bob, 'diary.answerGap', { date: day(1), mealSlot: 'dinner', answer: said })

beforeAll(async () => {
  h = await freshDb()
  bob = await signUp('bob')
  for (const meal of ['breakfast', 'lunch', 'dinner']) await log(2, meal)
  for (const meal of ['breakfast', 'lunch']) await log(1, meal)
})
afterAll(() => h.close())

it('asks about a main meal with nothing in it, and counts the day once it was skipped', async () => {
  expect(await gaps()).toEqual([{ date: day(1), mealSlot: 'dinner', name: 'Dinner' }])
  expect(await needed()).toBe(6)
  // no longer known: not asked again, and the day stays out
  await answer('unknown')
  expect(await gaps()).toEqual([])
  expect(await needed()).toBe(6)
  await answer('skipped')
  expect(await needed()).toBe(5)
})

it('asks again once the answer is taken back, and logging the meal answers it too', async () => {
  await answer(null)
  expect(await gaps()).toHaveLength(1)
  await log(1, 'dinner')
  expect(await gaps()).toEqual([])
  expect(await needed()).toBe(5)
})

it('takes no other answer', async () => {
  expect((await answer('maybe')).status).toBe(400)
})
