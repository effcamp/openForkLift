import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb, run, signUp } from '../helpers'
import { foods } from '@/db/schema'
import { searchFoodsInput } from '@forklift/contract/food/schemas'
import { searchFoods, upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let anne: Awaited<ReturnType<typeof signUp>>
let id: string
beforeAll(async () => {
  h = await freshDb()
  anne = await signUp('anne')
  const [r] = await upsertFoods(h.db, [{ source: 'csv', sourceId: '100', name: 'Pouletbrust, roh', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrients: { energy: 110, protein: 23 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'FSVO', attribution: 'FSVO', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood])
  id = r.id
  await h.db.update(foods).set({ names: { fr: 'Poulet, blanc, cru', en: 'Chicken breast, raw' } }).where(eq(foods.id, id))
})
afterAll(() => h.close())

describe('names in the diary', () => {
  it('an entry gets the English name; the food keeps its German one', async () => {
    const r = await run(anne, 'diary.add', { date: '2026-10-17', mealSlot: 'lunch', foodId: id, amount: 150, unit: 'g' })
    expect(r.status).toBe(200)
    expect(r.json.entry.name).toBe('Chicken breast, raw')
    const [f] = await h.db.select().from(foods).where(eq(foods.id, id))
    expect(f.name).toBe('Pouletbrust, roh')
  })
})

describe('names from the source merge with names added later', () => {
  it('a re-import adds languages and keeps the ones it did not bring', async () => {
    const base = { source: 'off', sourceId: '7610000000017', name: 'Vollmilch', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'ml', nutrients: { energy: 64 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL', attribution: 'OFF', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood
    const [r] = await upsertFoods(h.db, [{ ...base, names: { fr: 'Lait entier' } }])
    await upsertFoods(h.db, [{ ...base, names: { it: 'Latte intero' } }])
    const [f] = await h.db.select().from(foods).where(eq(foods.id, r.id))
    expect(f.names).toEqual({ fr: 'Lait entier', it: 'Latte intero' })
    const fr = await searchFoods(h.db, anne.id, searchFoodsInput.parse({ q: 'latte intero' }))
    expect(fr.items.map((x) => x.id)).toContain(r.id)
  })
})
