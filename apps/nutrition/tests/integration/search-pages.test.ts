import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let ann: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  ann = await signUp('ann')
  const base = {
    source: 'csv',
    brand: null,
    category: null,
    barcode: null,
    barcodeAliases: [],
    basisUnit: 'g',
    nutrientFlags: {},
    density: null,
    servings: [],
    defaultServingId: null,
    packageQuantity: null,
    packageUnit: null,
    ingredientsText: null,
    imageUrl: null,
    imageLicense: null,
    license: 'FSVO',
    attribution: 'FSVO',
    sourceUrl: null,
    language: 'en',
    qualityFlags: [],
    sourceUpdatedAt: null
  }
  await upsertFoods(h.db, [
    // the same food three times, as the USDA datasets deliver it
    ...[1, 2, 3].map(n => ({
      ...base,
      sourceId: `copy${n}`,
      name: 'Broccoli, raw',
      nutrients: n === 2 ? { energy: 34, protein: 2.8, fat: 0.4, carbohydrate: 6.6 } : { energy: 34 }
    })),
    ...Array.from({ length: 24 }, (_, n) => ({
      ...base,
      sourceId: `b${n}`,
      name: `Broccoli dish ${String(n).padStart(2, '0')}`,
      nutrients: n === 7 ? { energy: 100, protein: 20 } : { energy: 50 + n }
    }))
  ] as NormalizedFood[])
})
afterAll(() => h.close())

describe('search pages', () => {
  it('show each food once across pages, and page 2 starts where page 1 ended', async () => {
    const seen: string[] = []
    const names: string[] = []
    for (let page = 1; page <= 3; page++) {
      const r = await searchFoods(h.db, ann.id, searchSchema.parse({ q: 'broccoli', page, pageSize: 10 }))
      seen.push(...r.items.map(f => f.id))
      names.push(...r.items.map(f => f.name))
      expect(r.hasMore).toBe(page < 3)
    }
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(25)
    expect(names.filter(n => n === 'Broccoli, raw')).toHaveLength(1)
  })

  it('sorts by protein per kcal when asked, still only among matches', async () => {
    const r = await searchFoods(h.db, ann.id, searchSchema.parse({ q: 'broccoli', sort: 'protein' }))
    expect(r.items[0].name).toBe('Broccoli dish 07')
    expect(r.items.every(f => f.name.startsWith('Broccoli'))).toBe(true)
  })
})
