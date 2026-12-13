import { describe, expect, it } from 'vitest'
import { parseAnalysis } from '@/modules/ai/schema'

const good = {
  isFood: true,
  foods: [{ name: 'banana', searchTerms: ['bananas raw'], estimatedGrams: 120, portionDescription: 'one banana', confidence: 'high', notes: null }],
  uncertainties: [],
}

describe('AI response validation', () => {
  it('accepts a well-formed answer, as object or JSON string, with or without code fences', () => {
    expect(parseAnalysis(good).foods[0].name).toBe('banana')
    expect(parseAnalysis(JSON.stringify(good)).foods).toHaveLength(1)
    expect(parseAnalysis('```json\n' + JSON.stringify(good) + '\n```').isFood).toBe(true)
  })
  it('accepts an unknown weight as null', () => {
    const r = parseAnalysis({ ...good, foods: [{ ...good.foods[0], estimatedGrams: null }] })
    expect(r.foods[0].estimatedGrams).toBeNull()
  })
  it('rejects invalid JSON', () => {
    expect(() => parseAnalysis('Sure! Here is the analysis: banana')).toThrow(/valid JSON/)
  })
  it('rejects nutrient values smuggled into the answer', () => {
    expect(() => parseAnalysis({ ...good, foods: [{ ...good.foods[0], calories: 105 }] })).toThrow(/expected format/)
  })
  it('rejects impossible weights, unknown confidence and missing fields', () => {
    expect(() => parseAnalysis({ ...good, foods: [{ ...good.foods[0], estimatedGrams: -5 }] })).toThrow()
    expect(() => parseAnalysis({ ...good, foods: [{ ...good.foods[0], estimatedGrams: 50000 }] })).toThrow()
    expect(() => parseAnalysis({ ...good, foods: [{ ...good.foods[0], confidence: 'certain' }] })).toThrow()
    expect(() => parseAnalysis({ foods: [] })).toThrow()
  })
  it('rejects a contradictory answer', () => {
    expect(() => parseAnalysis({ ...good, isFood: false })).toThrow(/contradictory/)
  })
  it('supports several foods in one image', () => {
    const r = parseAnalysis({ ...good, foods: [good.foods[0], { ...good.foods[0], name: 'rice' }, { ...good.foods[0], name: 'chicken' }] })
    expect(r.foods.map((f) => f.name)).toEqual(['banana', 'rice', 'chicken'])
  })
})
