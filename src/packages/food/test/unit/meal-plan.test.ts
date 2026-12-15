import { describe, expect, it } from 'vitest'
import { cleanPlan } from '@/lib/mealPlan'

describe('meal plan', () => {
  it('tidies days, merges repeats and drops lines without a day', () => {
    expect(
      cleanPlan([
        { id: 'a', mealId: 'm', slot: 's', days: [3, 1, 3, 9, -1] },
        { id: 'b', mealId: 'm', slot: 's', days: [0] },
        { id: 'c', mealId: 'm', slot: 't', days: [] },
      ]),
    ).toEqual([{ id: 'a', mealId: 'm', slot: 's', days: [0, 1, 3] }])
  })
})
