// A year of real use (about 3,300 diary entries, daily weigh-ins and supplements): every screen's
// API answers in reasonable time and the year views stay complete.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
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
  const { PUT: putTargets } = await import('@/app/api/v1/me/targets/route')
  await call(putTargets, 'PUT', '/x', { cookie: u.cookie, body: { effectiveFrom: FROM, targets: { energy: 2400, protein: 160, water: 2500 } } })
  const { POST: add } = await import('@/app/api/v1/diary/entries/route')
  const first = await call(add, 'POST', '/x', { cookie: u.cookie, body: { date: FROM, mealSlot: 'breakfast', foodId: oats.id, amount: 80, unit: 'g' } })
  expect(first.status).toBe(201)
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

const timed = async (path: string, params?: Record<string, string>) => {
  const mod = await import(`@/app/api/v1/${path.split('?')[0]}/route`)
  const t = performance.now()
  const r = await call(mod.GET, 'GET', '/api/v1/' + path, { cookie: u.cookie, params })
  return { ...r, ms: performance.now() - t }
}

describe('a year of entries', () => {
  // generous ceilings for an in-process PGlite on a busy CI box; Postgres is several times faster
  it.each([
    ['analytics/history?from=' + FROM + '&to=' + TO, 4000],
    ['analytics/rings?from=' + FROM + '&to=' + TO, 4000],
    ['integration/summary?from=' + FROM + '&to=' + TO, 4000],
    ['analytics/nutrients?from=2026-10-01&to=' + TO, 3000],
    ['analytics/patterns?date=' + TO, 4000],
    ['checkin?date=' + TO, 4000],
    ['body-weights?from=' + FROM + '&to=' + TO, 2000],
    ['foods/recent', 2000],
    ['me/export', 8000],
  ])('%s', async (path, ceiling) => {
    const r = await timed(path)
    expect(r.status, JSON.stringify(r.json).slice(0, 200)).toBe(200)
    expect(r.ms, `${path} took ${Math.round(r.ms)} ms`).toBeLessThan(ceiling)
  })

  it('a day screen stays quick with a full year behind it', async () => {
    const r = await timed('diary/[date]', { date: TO })
    expect(r.status).toBe(200)
    expect(r.ms).toBeLessThan(1500)
  })

  it('the year views are complete: 365 days, every one logged', async () => {
    const r = await timed('integration/summary?from=' + FROM + '&to=' + TO)
    expect(r.json.days).toHaveLength(365)
    const rings = await timed('analytics/rings?from=' + FROM + '&to=' + TO)
    expect(rings.json.days).toHaveLength(365)
    expect(rings.json.days.every((d: { values: { energy?: number } }) => (d.values.energy ?? 0) > 2000)).toBe(true)
  })
})
