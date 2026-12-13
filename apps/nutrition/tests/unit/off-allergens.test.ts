import { describe, expect, it } from 'vitest'
import { offScores } from '@/modules/sources/off'

describe('allergens from Open Food Facts', () => {
  it('keeps the 14 declared allergens in English ids, traces apart, unknown tags out', () => {
    expect(offScores({ allergens_tags: ['en:milk', 'en:gluten', 'en:milk', 'fr:truc'], traces_tags: ['en:nuts', 'en:milk'] })).toEqual({ allergens: ['milk', 'gluten'], traces: ['nuts'] })
    expect(offScores({ allergens_tags: [] })).toEqual({})
  })
})

describe('product names in other languages', () => {
  it('keeps each app language Open Food Facts has', async () => {
    const { normalizeOffProduct } = await import('@/modules/sources/off')
    const f = normalizeOffProduct({ code: '7610000000017', product_name: 'Vollmilch', product_name_de: 'Vollmilch', product_name_fr: 'Lait entier', product_name_it: ' ', nutriments: { 'energy-kcal_100g': 64 } })!
    expect(f.names).toEqual({ de: 'Vollmilch', fr: 'Lait entier' })
  })
})
