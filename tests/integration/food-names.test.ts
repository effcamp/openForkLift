import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { foods } from '@/db/schema'
import { searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let anne: Awaited<ReturnType<typeof signUp>>
let id: string
beforeAll(async () => {
  h = await freshDb()
  anne = await signUp('anne')
  await call(patchMe, 'PATCH', '/x', { cookie: anne.cookie, body: { locale: 'fr' } })
  const [r] = await upsertFoods(h.db, [{ source: 'swiss', sourceId: '100', name: 'Pouletbrust, roh', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrients: { energy: 110, protein: 23 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'FSVO', attribution: 'FSVO', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood])
  id = r.id
  await h.db.update(foods).set({ names: { fr: 'Poulet, blanc, cru' } }).where(eq(foods.id, id))
})
afterAll(() => h.close())

describe('names in the diary', () => {
  it('a French user logs the French name; the food keeps its German one', async () => {
    const r = await call(add, 'POST', '/x', { cookie: anne.cookie, body: { date: '2026-10-17', mealSlot: 'lunch', foodId: id, amount: 150, unit: 'g' } })
    expect(r.status).toBe(201)
    expect(r.json.entry.name).toBe('Poulet, blanc, cru')
    const [f] = await h.db.select().from(foods).where(eq(foods.id, id))
    expect(f.name).toBe('Pouletbrust, roh')
  })
  it('a French search ranks the record whose French name starts with the word first', async () => {
    const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'FSVO', attribution: 'FSVO', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null }
    const ids = await upsertFoods(h.db, [
      { ...base, source: 'swiss', sourceId: 'g200', name: 'Pommes Frites', nutrients: { energy: 300 } },
      { ...base, source: 'swiss', sourceId: 'g201', name: 'Apfel, roh', nutrients: { energy: 52 } },
    ] as NormalizedFood[])
    await h.db.update(foods).set({ names: { fr: 'Pommes frites' }, searchText: 'pommes frites' }).where(eq(foods.id, ids[0].id))
    await h.db.update(foods).set({ names: { fr: 'Pomme, crue' }, searchText: 'apfel, roh pomme crue' }).where(eq(foods.id, ids[1].id))
    const fr = await searchFoods(h.db, anne.id, searchSchema.parse({ q: 'pomme' }), 'fr')
    expect(fr.items[0].name).toBe('Apfel, roh')
  })
})

describe('re-importing the Swiss catalogue', () => {
  it('keeps the words added by the names import', async () => {
    const [before] = await h.db.select().from(foods).where(eq(foods.id, id))
    await h.db.update(foods).set({ searchText: `${before.searchText} poulet blanc cru` }).where(eq(foods.id, id))
    const again = { source: 'swiss', sourceId: '100', name: 'Pouletbrust, roh', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrients: { energy: 111, protein: 23 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'FSVO', attribution: 'FSVO', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood
    await upsertFoods(h.db, [again])
    let [f] = await h.db.select().from(foods).where(eq(foods.id, id))
    expect(f.searchText).toContain('poulet blanc cru')
    expect(f.nutrients.energy).toBe(111)
    // a renamed record starts from its new name
    await upsertFoods(h.db, [{ ...again, name: 'Huhn, Brust, roh' }])
    ;[f] = await h.db.select().from(foods).where(eq(foods.id, id))
    expect(f.searchText).toBe('huhn, brust, roh')
  })
})

describe('names from the source merge with names added later', () => {
  it('a re-import adds languages and keeps the ones it did not bring', async () => {
    const base = { source: 'off', sourceId: '7610000000017', name: 'Vollmilch', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'ml', nutrients: { energy: 64 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL', attribution: 'OFF', sourceUrl: null, language: 'de', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood
    const [r] = await upsertFoods(h.db, [{ ...base, names: { fr: 'Lait entier' } }])
    await upsertFoods(h.db, [{ ...base, names: { it: 'Latte intero' } }])
    const [f] = await h.db.select().from(foods).where(eq(foods.id, r.id))
    expect(f.names).toEqual({ fr: 'Lait entier', it: 'Latte intero' })
    const fr = await searchFoods(h.db, anne.id, searchSchema.parse({ q: 'latte intero' }))
    expect(fr.items.map((x) => x.id)).toContain(r.id)
  })
})
