import { describe, expect, it } from 'vitest'
import { looksLikeDrink, volumeMl, waterMl, type WaterEntry } from '../water.ts'

const drunk = (more: Partial<WaterEntry>): WaterEntry => ({
  mealSlot: 'drinks',
  amount: 250,
  unit: 'ml',
  equivalentQuantity: null,
  equivalentUnit: null,
  nutrients: {},
  ...more
})

describe('what counts as water', () => {
  it('is every drink without alcohol, in any unit of volume', () => {
    expect(waterMl(drunk({}))).toBe(250)
    expect(waterMl(drunk({ amount: 1.5, unit: 'l' }))).toBe(1500)
    expect(waterMl(drunk({ amount: 1, unit: 'cup' }))).toBeCloseTo(236.6, 1)
    expect(waterMl(drunk({ amount: 1, unit: 'serving:can', equivalentQuantity: 330, equivalentUnit: 'ml' }))).toBe(330)
    const beer = drunk({ nutrients: { alcohol: 9.75 } })
    expect([waterMl(beer), volumeMl(beer)]).toEqual([0, 250])
  })

  it('is what was drunk with a meal too, but not oil', () => {
    expect(waterMl(drunk({ mealSlot: 'lunch', nutrients: { energy: 105 } }))).toBe(250)
    expect(waterMl(drunk({ mealSlot: 'lunch', amount: 10, nutrients: { energy: 88 } }))).toBe(0)
    // a cup of chickpeas, once somebody said what it weighs
    const cup = { mealSlot: 'lunch', amount: 1, unit: 'cup', nutrients: { energy: 200 } }
    expect(waterMl(drunk({ ...cup, snapshot: { density: 0.7 } }))).toBe(0)
    expect(waterMl(drunk({ ...cup, snapshot: { density: 1.03 } }))).toBeCloseTo(236.6, 1)
  })

  it('is a drink that is only known by its weight, and no other food', () => {
    const weighed = { mealSlot: 'lunch', unit: 'g', nutrients: { energy: 50 } }
    expect(waterMl(drunk({ ...weighed, name: 'Ice Tea Peach' }))).toBe(250)
    expect(waterMl(drunk({ ...weighed, name: 'Peach', servingLabels: '500 ml' }))).toBe(250)
    expect(waterMl(drunk({ ...weighed, name: 'Peach' }))).toBe(0)
    expect(looksLikeDrink('Café crème', '')).toBe(true)
  })
})
