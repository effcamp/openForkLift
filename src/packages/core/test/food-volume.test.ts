import { describe, expect, it } from 'vitest'
import { densityOf, weighed } from '../food-volume.ts'

describe('what a volume weighs', () => {
  it('is grams per ml, in any unit of volume', () => {
    expect(densityOf({ amount: 125, unit: 'ml', grams: 87 })).toBeCloseTo(0.696)
    expect(densityOf({ amount: 0.5, unit: 'cup', grams: 87 })).toBeCloseTo(0.7355, 3)
    expect(densityOf({ amount: 1, unit: 'tbsp', grams: 21 })).toBeCloseTo(1.42, 2)
  })

  it('takes no number that no food has', () => {
    expect(densityOf({ amount: 1, unit: 'cup', grams: 870 })).toBeNull()
    expect(densityOf({ amount: 1, unit: 'l', grams: 8 })).toBeNull()
    expect(densityOf({ amount: 0, unit: 'ml', grams: 8 })).toBeNull()
    expect(densityOf({ amount: 1, unit: 'ml', grams: 0 })).toBeNull()
  })

  it('goes before the catalogue, for foods by weight and by volume', () => {
    const said = { amount: 100, unit: 'ml', grams: 60 } as const
    expect(weighed({ basisUnit: 'g', density: null }, said).density).toBe(0.6)
    expect(weighed({ basisUnit: 'ml', density: 1 }, said).density).toBe(0.6)
    const bar = { basisUnit: 'serving', density: null }
    expect(weighed(bar, said)).toBe(bar)
    const beans = { basisUnit: 'g', density: 0.7 }
    expect(weighed(beans, null)).toBe(beans)
    expect(weighed(beans, { ...said, grams: 6000 })).toBe(beans)
  })
})
