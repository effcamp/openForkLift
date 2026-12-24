// What a cup of a food weighs, as the phone knows it: the server's answers with what still waits here on top.
import { describe, expect, it } from 'vitest'
import type { FoodVolumeWeight, NutritionBasis } from '@forklift/contract/food/types'
import { enqueue, measuredBy, withWaiting, type WeightWrite } from './food-weights.ts'

const beans: NutritionBasis = { basisUnit: 'g', nutrients: { energy: 90 } }
const half = { amount: 0.5, unit: 'cup', grams: 87 } as const
const write = (id: string, foodId: string, grams: number | null): WeightWrite => ({ ...half, id, foodId, grams })
const served: FoodVolumeWeight[] = [{ foodId: 'beans', ...half }]

describe('withWaiting', () => {
  it('goes by the last thing said, wherever it is', () => {
    expect(withWaiting(served, []).get('beans')).toEqual(half)
    expect(withWaiting(served, [write('1', 'beans', 90)]).get('beans')).toEqual({ ...half, grams: 90 })
    expect(withWaiting(served, [write('1', 'beans', null)]).has('beans')).toBe(false)
    expect(withWaiting([], [write('1', 'rice', 80)]).get('rice')).toEqual({ ...half, grams: 80 })
  })
  it('keeps one answer waiting per food', () => {
    const list = [write('1', 'beans', 80), write('2', 'rice', 70), write('3', 'beans', 90)].reduce(enqueue, [])
    expect(list.map(w => w.id)).toEqual(['2', '3'])
  })
})

describe('measuredBy', () => {
  it('makes a food go by the answer, also over what the catalogue says', () => {
    expect(measuredBy(beans, half).density).toBeCloseTo(0.7355, 3)
    expect(measuredBy({ ...beans, density: 1 }, half).density).toBeCloseTo(0.7355, 3)
    expect(measuredBy(beans, undefined)).toBe(beans)
  })
  it('leaves something logged by the numbers it was logged with, and fills in only what it lacks', () => {
    expect(measuredBy({ ...beans, density: 1 }, half, true).density).toBe(1)
    expect(measuredBy(beans, half, true).density).toBeCloseTo(0.7355, 3)
  })
})
