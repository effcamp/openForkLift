// A year of real use (about 3,300 diary entries, daily weigh-ins and supplements): every screen's
// API answers in reasonable time and the year views stay complete.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { exported, freshDb, run, signUp, userOf } from '../helpers'
import type { FoodOp } from '@forklift/contract/food/ops'
import { rings } from '@/modules/analytics/service'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let u: Awaited<ReturnType<typeof signUp>>
const TO = '2026-10-31'
const FROM = '2025-11-01'

const food = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})

beforeAll(async () => {
  h = await freshDb()
  u = await signUp('year')
  const [oats] = await upsertFoods(h.db, [food({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5, fibre: 10.1, iron: 4.3, magnesium: 138 } })])
  await run(u, 'targets.set', { effectiveFrom: FROM, targets: { energy: 2400, protein: 160, water: 2500 } })
  const first = await run(u, 'diary.add', { date: FROM, mealSlot: 'breakfast', foodId: oats.id, amount: 80, unit: 'g' })
  expect(first.status).toBe(200)
  // copy that entry onto every day of the year, nine times a day over the four meals
  await h.db.execute(sql`
    insert into diary_entries (user_id, date, meal_slot, position, food_id, source_kind, name, amount, unit, equivalent_quantity, equivalent_unit, nutrients, nutrient_flags, snapshot)
    select e.user_id, (${FROM}::date + d), (array['breakfast','lunch','dinner','snacks'])[1 + (n % 4)], n, e.food_id, e.source_kind, e.name, e.amount, e.unit, e.equivalent_quantity, e.equivalent_unit, e.nutrients, e.nutrient_flags, e.snapshot
    from diary_entries e, generate_series(0, 364) d, generate_series(1, 9) n
    where e.id = ${first.json.entry.id}`)
  await h.db.execute(sql`insert into body_weights (user_id, date, weight_kg, source) select ${u.id}::uuid, (${FROM}::date + d), 80 - d * 0.01, 'manual' from generate_series(0, 364) d`)
  const n = await h.db.execute(sql`select count(*)::int as n from diary_entries where user_id = ${u.id}`)
  expect((((n as unknown as { rows?: { n: number }[] }).rows ?? (n as unknown as { n: number }[]))[0]).n).toBeGreaterThan(3000)
}, 120_000)
afterAll(() => h.close())

const timed = async <T>(what: () => Promise<T>) => {
  const t = performance.now()
  return { r: await what(), ms: performance.now() - t }
}

describe('a year of entries', () => {
  // generous ceilings for an in-process PGlite on a busy CI box; Postgres is several times faster
  it.each<[FoodOp, unknown, number]>([
    ['analytics.history', { from: FROM, to: TO }, 4000],
    ['analytics.nutrients', { from: '2026-10-01', to: TO }, 3000],
    ['checkIn.get', { date: TO }, 4000],
    ['checkIn.foodWeight', { date: TO }, 4000],
    ['foods.recent', undefined, 2000],
    ['diary.day', { date: TO }, 1500],
  ])('%s', async (op, input, ceiling) => {
    const { r, ms } = await timed(() => run(u, op, input))
    expect(r.status, JSON.stringify(r.json).slice(0, 200)).toBe(200)
    expect(ms, `${op} took ${Math.round(ms)} ms`).toBeLessThan(ceiling)
  })

  it('the export', async () => {
    const { r, ms } = await timed(() => exported(u))
    expect(JSON.parse(r.text).diary.length).toBeGreaterThan(3000)
    expect(ms).toBeLessThan(8000)
  })

  it('the year of rings is complete: 365 days, every one logged', async () => {
    const { r, ms } = await timed(async () => rings(h.db, await userOf(u), FROM, TO))
    expect(ms).toBeLessThan(4000)
    expect(r).toHaveLength(365)
    expect(r.every((d) => (d.values.energy ?? 0) > 2000)).toBe(true)
  })
})
