import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let oatsId: string
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  const [oats] = await upsertFoods(h.db, [{ source: 'usda', sourceId: 'o', name: 'Oats, rolled', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrients: { energy: 379 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood])
  oatsId = oats.id
  for (const d of ['2026-10-18', '2026-10-19', '2026-10-25'])
    await run(alice, 'diary.add', { date: d, mealSlot: 'breakfast', foodId: oats.id, amount: 80, unit: 'g' })
  await run(alice, 'diary.add', { date: '2026-10-19', mealSlot: 'lunch', custom: { name: 'Canteen', nutrients: { energy: 700 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
})
afterAll(() => h.close())

describe('shopping list from planned days', () => {
  it('adds up weights per food within the range and counts portions without a weight', async () => {
    const r = await run(alice, 'diary.shopping', { from: '2026-10-18', to: '2026-10-24' })
    expect(r.status).toBe(200)
    expect(r.json.items).toEqual([
      { name: 'Canteen', foodId: null, unit: null, quantity: null, times: 1 },
      expect.objectContaining({ name: 'Oats, rolled', unit: 'g', quantity: 160, times: 2 }),
    ])
  })
  it('counts the meal plan: not a day it is skipped on, nor a meal logged already', async () => {
    // Monday 2 to Sunday 8 November
    const week = { from: '2026-11-02', to: '2026-11-08' }
    const day = '2026-11-01'
    const kept = await run(alice, 'diary.add', { date: day, mealSlot: 'breakfast', foodId: oatsId, amount: 50, unit: 'g' })
    const canteen = await run(alice, 'diary.add', { date: day, mealSlot: 'breakfast', custom: { name: 'Canteen', nutrients: { energy: 700 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
    const entryIds = [kept, canteen].map((r) => (r.json as { entry: { id: string } }).entry.id)
    const meal = (await run(alice, 'savedMeals.create', { name: 'Usual', entryIds })).json as { meal: { id: string } }
    const mealId = meal.meal.id
    const plan = (mealPlan: object[]) => run(alice, 'me.update', { settings: { mealPlan } })
    const list = async () => ((await run(alice, 'diary.shopping', week)).json as { items: { name: string; quantity: number | null; times: number }[] }).items.map((i) => [i.name, i.quantity, i.times])

    // Monday, Tuesday and Wednesday, without the Tuesday; and a meal the diary does not have
    await plan([{ id: 'a', mealId, slot: 'breakfast', days: [1, 2, 3], skip: ['2026-11-03'] }, { id: 'b', mealId, slot: 'gone', days: [1] }])
    expect(await list()).toEqual([['Canteen', null, 2], ['Oats, rolled', 100, 2]])
    // Monday's is logged ahead: still once
    await run(alice, 'savedMeals.log', { id: mealId, date: '2026-11-02', mealSlot: 'breakfast' })
    expect(await list()).toEqual([['Canteen', null, 2], ['Oats, rolled', 100, 2]])
    // the same food logged besides adds up with it
    await run(alice, 'diary.add', { date: '2026-11-04', mealSlot: 'dinner', foodId: oatsId, amount: 80, unit: 'g' })
    expect(await list()).toEqual([['Canteen', null, 2], ['Oats, rolled', 180, 3]])
    await plan([])
    expect(await list()).toEqual([['Canteen', null, 1], ['Oats, rolled', 130, 2]])
  })
  it('counts a planned meal once that is logged in another meal than it is planned in now', async () => {
    const week = { from: '2026-11-09', to: '2026-11-15' }
    const food = await run(alice, 'diary.add', { date: '2026-11-01', mealSlot: 'snacks', foodId: oatsId, amount: 50, unit: 'g' })
    const meal = (await run(alice, 'savedMeals.create', { name: 'Moved', entryIds: [(food.json as { entry: { id: string } }).entry.id] })).json as { meal: { id: string } }
    const mealId = meal.meal.id
    const line = (id: string, slot: string, skip?: string[]) => ({ id, mealId, slot, days: [1], ...(skip && { skip }) })
    const plan = (mealPlan: object[]) => run(alice, 'me.update', { settings: { mealPlan } })
    const oats = async () => ((await run(alice, 'diary.shopping', week)).json as { items: { quantity: number | null }[] }).items.map((i) => i.quantity)

    // Monday's breakfast is logged ahead, then its line of the plan goes to lunch
    await plan([line('a', 'breakfast')])
    await run(alice, 'savedMeals.log', { id: mealId, date: '2026-11-09', mealSlot: 'breakfast' })
    await plan([line('a', 'lunch')])
    expect(await oats()).toEqual([50])
    // planned twice that day: the logged one stands for one of them only
    await plan([line('a', 'lunch'), line('b', 'dinner')])
    expect(await oats()).toEqual([100])
    // logged where it is planned, it says nothing about the other one
    await plan([line('a', 'breakfast'), line('b', 'dinner')])
    expect(await oats()).toEqual([100])
    await plan([line('a', 'breakfast', ['2026-11-09']), line('b', 'dinner')])
    expect(await oats()).toEqual([100])
    // skipped at lunch and eaten at breakfast instead: dinner's is still to buy
    await plan([line('a', 'lunch', ['2026-11-09']), line('b', 'dinner')])
    expect(await oats()).toEqual([100])
    await plan([])
  })
})
