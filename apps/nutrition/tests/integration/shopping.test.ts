import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as shopping } from '@/app/api/v1/diary/shopping/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  const [oats] = await upsertFoods(h.db, [
    {
      source: 'usda',
      sourceId: 'o',
      name: 'Oats, rolled',
      brand: null,
      category: null,
      barcode: null,
      barcodeAliases: [],
      basisUnit: 'g',
      nutrients: { energy: 379 },
      nutrientFlags: {},
      density: null,
      servings: [],
      defaultServingId: null,
      packageQuantity: null,
      packageUnit: null,
      ingredientsText: null,
      imageUrl: null,
      imageLicense: null,
      license: 'CC0-1.0',
      attribution: 'USDA',
      sourceUrl: null,
      language: 'en',
      qualityFlags: [],
      sourceUpdatedAt: null
    } as NormalizedFood
  ])
  for (const d of ['2026-10-18', '2026-10-19', '2026-10-25'])
    await call(add, 'POST', '/x', {
      cookie: alice.cookie,
      body: { date: d, mealSlot: 'breakfast', foodId: oats.id, amount: 80, unit: 'g' }
    })
  await call(add, 'POST', '/x', {
    cookie: alice.cookie,
    body: {
      date: '2026-10-19',
      mealSlot: 'lunch',
      custom: { name: 'Canteen', nutrients: { energy: 700 } },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom'
    }
  })
})
afterAll(() => h.close())

describe('shopping list from planned days', () => {
  it('adds up weights per food within the range and counts portions without a weight', async () => {
    const r = await call(shopping, 'GET', '/x?from=2026-10-18&to=2026-10-24', { cookie: alice.cookie })
    expect(r.status).toBe(200)
    expect(r.json.items).toEqual([
      { name: 'Canteen', foodId: null, unit: null, quantity: null, times: 1 },
      expect.objectContaining({ name: 'Oats, rolled', unit: 'g', quantity: 160, times: 2 })
    ])
  })
})
