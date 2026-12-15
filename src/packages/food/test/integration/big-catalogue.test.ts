// The bundled datasets as a server loads them, with a few packaged products beside them: what people
// type finds the plain food first, once, and products when they ask for one.
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { searchFoodsInput } from '@forklift/contract/food/schemas'
import { foods, importRuns } from '@/db/schema'
import { loadMissing } from '@/jobs/import/seed-catalogue'
import { foodCategories, searchFoods, upsertFoods } from '@/modules/foods/service'
import { normalizeOffProduct } from '@/modules/sources/off'
import type { NormalizedFood } from '@/modules/sources/types'
import { freshDb, signUp } from '../helpers'

const SEED = fileURLToPath(new URL('../../../../../catalogue/foods', import.meta.url))
let h: Awaited<ReturnType<typeof freshDb>>
let me: string
const log: string[] = []
const product = (code: string, name: string, brands: string, scans = 0, modified = 1) =>
  normalizeOffProduct({ code, product_name: name, brands, unique_scans_n: scans, last_modified_t: modified, categories_tags: ['en:snacks'], nutriments: { 'energy-kcal_100g': 100, proteins_100g: 5, fat_100g: 1, carbohydrates_100g: 10 } }) as NormalizedFood

beforeAll(async () => {
  h = await freshDb()
  me = (await signUp('ann')).id
  await loadMissing(h.db, SEED, (l) => log.push(l))
  await upsertFoods(h.db, [product('4006381333931', 'Banana', 'Chiquita', 900), product('5449000000996', 'Salmon', 'Ocean'), product('3017620422003', 'Cheerios', 'General Mills', 500), product('96385074', 'Cheerios', 'Nobody')])
}, 120_000)
afterAll(() => h.close())

const names = async (q: string) => (await searchFoods(h.db, me, searchFoodsInput.parse({ q }))).items

describe('the bundled food data', () => {
  it('loads every dataset, each as an import run', async () => {
    expect(log.join('\n')).toMatch(/Foundation[^]*Canadian Nutrient File: \d{4}[^]*FNDDS\): \d{4}[^]*SR Legacy: \d{4}/)
    const runs = await h.db.select().from(importRuns)
    expect(runs.every((r) => r.status === 'done')).toBe(true)
    const [{ n }] = (await h.db.execute<{ n: number }>(sql`select count(*)::int as n from ${foods} where license = 'OGL-Canada-2.0' and source = 'cnf'`) as unknown as { rows: { n: number }[] }).rows
    expect(n).toBeGreaterThan(2000)
  })
  it('loads nothing twice, and only what is missing on an upgrade', async () => {
    expect(await loadMissing(h.db, SEED)).toBe(false)
    await h.db.execute(sql`delete from food_catalogue.import_runs where file_name like 'cnf-%'`)
    const again: string[] = []
    await loadMissing(h.db, SEED, (l) => again.push(l))
    expect(again).toHaveLength(1)
    expect(again[0]).toMatch(/^Canadian Nutrient File/)
  })
})

describe('search over all of it', () => {
  it.each([
    ['egg', /^Egg, whole, raw$/],
    ['eggs', /^Egg, whole, raw$/],
    ['banana', /^Bananas?, .*raw$/],
    ['milk', /^Milk, whole$/],
    ['salmon', /^Fish, salmon,.* raw$/],
    ['rolled oats', /^Oats, .*rolled/],
    ['ground beef', /^Beef, ground, raw$/],
    ['cheddar cheese', /^Cheese, cheddar$/i],
    ['poutine', /^Poutine$/],
  ])('%s finds the plain food first', async (q, want) => {
    expect((await names(q))[0].name).toMatch(want)
  })
  it('shows the same food of several sources once', async () => {
    const found = (await names('banana raw')).map((f) => f.name)
    expect(found.filter((n) => /^Bananas?, raw$/.test(n))).toHaveLength(1)
  })
  it('puts the product people scan first among products', async () => {
    const found = (await names('cheerios')).filter((f) => f.source === 'off')
    expect(found.map((f) => f.brand)).toEqual(['General Mills', 'Nobody'])
  })
  it('forgives a typo', async () => {
    expect((await names('brocolli'))[0].name).toMatch(/^Broccoli/)
  })
  it('keeps products out of the categories to browse', async () => {
    const list = (await foodCategories(h.db, me)).map((c) => c.name)
    expect(list).toContain('Dairy and Egg Products')
    expect(list).not.toContain('snacks')
  })
})

describe('a refresh', () => {
  it('rewrites only products the source changed, and a live lookup keeps the scan count', async () => {
    const same = product('4006381333931', 'Banana', 'Chiquita', 900)
    expect(await upsertFoods(h.db, [same], null, { changedOnly: true })).toHaveLength(0)
    const live = product('4006381333931', 'Banana', 'Chiquita', 0, 2)
    expect(await upsertFoods(h.db, [live], null, { changedOnly: true })).toHaveLength(1)
    const [{ p }] = (await h.db.execute(sql`select popularity::int as p from ${foods} where source_id = '4006381333931'`) as unknown as { rows: { p: number }[] }).rows
    expect(p).toBe(900)
  })
})
