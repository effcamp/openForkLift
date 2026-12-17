import { afterAll, beforeAll, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { CheckInState, FoodWeight } from '@forklift/contract/food/types'
import { body, useBodySource } from '@/modules/body/source'
import { freshDb, run, signUp } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let bob: Awaited<ReturnType<typeof signUp>>
const TODAY = new Date().toISOString().slice(0, 10)
const day = (n: number) => new Date(Date.parse(TODAY + 'T12:00:00Z') - n * 86_400_000).toISOString().slice(0, 10)
const read = async (from?: string) => (await run(bob, 'checkIn.foodWeight', { date: TODAY, from })).json as FoodWeight
const DAYS = 119

beforeAll(async () => {
  h = await freshDb()
  bob = await signUp('bob')
})
afterAll(async () => {
  useBodySource(null)
  await h.close()
})

it('has nothing to say before there is anything', async () => {
  expect(await read()).toMatchObject({ ready: false, first: null, days: [], weeks: [], verdict: null, wait: null, fat: null })
})

it('puts food, weight and the scale next to each other, with the burn and trend of the check-in', async () => {
  for (const mealSlot of ['breakfast', 'lunch', 'dinner'])
    await run(bob, 'diary.add', { date: day(DAYS), mealSlot, custom: { name: 'Food', nutrients: { energy: 750 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
  await h.db.execute(sql`
    insert into diary_entries (user_id, date, meal_slot, position, source_kind, name, amount, unit, equivalent_quantity, equivalent_unit, nutrients, nutrient_flags, snapshot)
    select e.user_id, e.date + d, e.meal_slot, e.position, e.source_kind, e.name, e.amount, e.unit, e.equivalent_quantity, e.equivalent_unit, e.nutrients, e.nutrient_flags, e.snapshot
    from diary_entries e, generate_series(1, ${DAYS - 1}) d where not (d = ${DAYS - 3} and e.meal_slot = 'lunch')`)
  await h.db.execute(sql`insert into body_weights (user_id, date, weight_kg, source) select ${bob.id}::uuid, ${day(DAYS)}::date + d, 85 - d * 0.04, 'manual' from generate_series(0, ${DAYS - 1}) d`)
  useBodySource({ ...body(), fat: () => Promise.resolve(Array.from({ length: DAYS }, (_, i) => ({ date: day(DAYS - i), pct: 25 - i * 0.03 }))) })

  const all = await read()
  const checkIn = (await run(bob, 'checkIn.get', { date: TODAY })).json as CheckInState
  expect(all).toMatchObject({ ready: true, burn: checkIn.estimate.tdee, trendKg: checkIn.trendKg, first: day(DAYS), wait: null })
  expect(all.days).toHaveLength(DAYS)
  // 2,250 eaten and 0.28 kg a week lost: the food explains the scale
  expect(all.verdict).toMatchObject({ kind: 'agree', weeks: 4, eaten: 2250 })
  expect(all.fat?.direction).toBe('down')
  expect(all.days.find((d) => d.date === day(3))).toMatchObject({ full: false, open: ['Lunch'], kcal: 1500 })
  expect(all.days.at(-1)).toMatchObject({ date: day(1), full: true, open: [], kcal: 2250, trendKg: all.trendKg })

  // a shorter stretch shows less and says the same
  const month = await read(day(28))
  expect(month.days).toHaveLength(28)
  expect(month.days[0]).toEqual(all.days.at(-28))
  expect(month.weeks.length).toBeLessThan(7)
  expect(month.verdict).toEqual(all.verdict)
})
