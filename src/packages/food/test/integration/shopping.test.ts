import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  const [oats] = await upsertFoods(h.db, [{ source: 'usda', sourceId: 'o', name: 'Oats, rolled', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrients: { energy: 379 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null } as NormalizedFood])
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
})
