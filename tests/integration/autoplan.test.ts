import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as preview, POST as apply } from '@/app/api/v1/diary/autoplan/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { GET as getDay } from '@/app/api/v1/diary/[date]/route'
import { PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let kai: Awaited<ReturnType<typeof signUp>>
const TODAY = new Date().toISOString().slice(0, 10)
const day = (n: number) => new Date(Date.parse(TODAY + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
const TOMORROW = day(1)
let ids: Record<string, string>

beforeAll(async () => {
  h = await freshDb()
  kai = await signUp('kai')
  const base = { source: 'swiss', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'x', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  const rows = await upsertFoods(h.db, [
    { ...base, sourceId: 'oats', name: 'Oats', nutrients: { energy: 380, protein: 13 } },
    { ...base, sourceId: 'chicken', name: 'Chicken breast', nutrients: { energy: 165, protein: 31 } },
    { ...base, sourceId: 'rice', name: 'Rice, cooked', nutrients: { energy: 130, protein: 2.7 } },
    { ...base, sourceId: 'pasta', name: 'Pasta, cooked', nutrients: { energy: 160, protein: 5.5 } },
    { ...base, sourceId: 'salmon', name: 'Salmon', nutrients: { energy: 210, protein: 22 } },
    { ...base, sourceId: 'mystery', name: 'Mystery stew', nutrients: { protein: 5 } },
  ] as NormalizedFood[])
  ids = Object.fromEntries(rows.map((r) => [r.sourceId, r.id]))
  await call(putTargets, 'PUT', '/x', { cookie: kai.cookie, body: { effectiveFrom: day(-60), targets: { energy: 2000, protein: 150 } } })
  const log = (date: string, mealSlot: string, food: string, amount: number) => call(add, 'POST', '/x', { cookie: kai.cookie, body: { date, mealSlot, foodId: ids[food], amount, unit: 'g' } })
  for (let d = -10; d <= -1; d++) {
    await log(day(d), 'breakfast', 'oats', 100) // 380 kcal
    if (d % 2) {
      await log(day(d), 'lunch', 'chicken', 200) // 330 + 325 = 655 kcal, 67 g protein
      await log(day(d), 'lunch', 'rice', 250)
    } else {
      await log(day(d), 'lunch', 'pasta', 400) // 640 kcal, 22 g protein
    }
    await log(day(d), 'dinner', 'salmon', 250) // 525 kcal
  }
  await log(day(-3), 'snacks', 'mystery', 300) // unknown energy: never planned with
})
afterAll(() => h.close())

describe('plan this day for me', () => {
  it('builds tomorrow from your own meals, protein first, scaled onto the target', async () => {
    const r = await call(preview, 'GET', `/x?date=${TOMORROW}`, { cookie: kai.cookie })
    expect(r.status).toBe(200)
    const p = r.json.plan
    expect(p.meals.map((m: { slot: string }) => m.slot)).toEqual(['breakfast', 'lunch', 'dinner'])
    expect(p.meals[1].items.map((i: { name: string }) => i.name)).toEqual(['Chicken breast', 'Rice, cooked'])
    expect(p.meals.flatMap((m: { items: { name: string }[] }) => m.items.map((i) => i.name))).not.toContain('Mystery stew')
    expect(Math.abs(p.totals.energy - 2000)).toBeLessThan(100)
    expect(p.scale).toBeGreaterThan(1)
    expect(p.scale).toBeLessThanOrEqual(1.27) // a quarter, plus rounding to 5 g
    // amounts you can weigh
    for (const i of p.meals.flatMap((m: { items: { amount: number }[] }) => m.items)) expect(i.amount % 5).toBe(0)
  })

  it('shuffle shows another good day; logging puts the previewed one in the diary', async () => {
    const a = (await call(preview, 'GET', `/x?date=${TOMORROW}&variant=1`, { cookie: kai.cookie })).json.plan
    expect(a.variants).toBeGreaterThan(1)
    const r = await call(apply, 'POST', '/x', { cookie: kai.cookie, body: { date: TOMORROW, variant: 1 } })
    expect(r.status).toBe(201)
    const d = await call(getDay, 'GET', '/x', { cookie: kai.cookie, params: { date: TOMORROW } })
    expect(Math.round(d.json.totals.food.totals.energy)).toBe(Math.round(a.totals.energy))
    // the day is full now
    expect((await call(preview, 'GET', `/x?date=${TOMORROW}`, { cookie: kai.cookie })).json.plan).toBeNull()
  })

  it('fills only the open meals and counts what is already logged', async () => {
    const d2 = day(2)
    await call(add, 'POST', '/x', { cookie: kai.cookie, body: { date: d2, mealSlot: 'breakfast', foodId: ids.oats, amount: 150, unit: 'g' } })
    const p = (await call(preview, 'GET', `/x?date=${d2}`, { cookie: kai.cookie })).json
    expect(p.left.energy).toBe(2000 - 570)
    expect(p.plan.meals.map((m: { slot: string }) => m.slot)).not.toContain('breakfast')
  })

  it('stays within a week', async () => {
    expect((await call(preview, 'GET', `/x?date=${day(30)}`, { cookie: kai.cookie })).status).toBe(400)
  })

  it('stays quick with ten meals a day', async () => {
    const slots = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, name: `Meal ${i}` }))
    const many = await signUp('many')
    await call(patchMe, 'PATCH', '/x', { cookie: many.cookie, body: { settings: { mealSlots: slots } } })
    await call(putTargets, 'PUT', '/x', { cookie: many.cookie, body: { effectiveFrom: day(-30), targets: { energy: 2500, protein: 150 } } })
    for (let d = -8; d <= -1; d++) for (let k = 0; k < 10; k++) await call(add, 'POST', '/x', { cookie: many.cookie, body: { date: day(d), mealSlot: `m${k}`, foodId: ids[['oats', 'chicken', 'rice', 'pasta', 'salmon'][(d + k + 20) % 5]], amount: 100, unit: 'g' } })
    const t0 = Date.now()
    const r = await call(preview, 'GET', `/x?date=${TOMORROW}`, { cookie: many.cookie })
    expect(r.status).toBe(200)
    expect(r.json.plan.meals.length).toBeGreaterThan(5)
    expect(Date.now() - t0).toBeLessThan(3000)
  })
})
