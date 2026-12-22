import { describe, expect, it } from 'vitest'
import { checkInFor, kgToUnit, latestWeightKg, unitToKg, weightUnitOf } from './food-body.ts'

const NOW = Date.parse('2026-12-14T12:00:00')

describe('the body numbers for the food screens', () => {
  it('takes the latest weigh-in in kg, in either unit', () => {
    expect(
      latestWeightKg(
        {
          unit: 'kg',
          bodyweight: [
            { d: '2026-12-01', w: 82, t: 1 },
            { d: '2026-12-14', w: 80.5, t: NOW }
          ]
        },
        NOW
      )
    ).toBe(80.5)
    expect(latestWeightKg({ unit: 'lb', bodyweight: [{ d: '2026-12-14', w: 176.4, t: NOW }] }, NOW)).toBe(80)
  })
  it('says nothing without a recent weigh-in', () => {
    expect(latestWeightKg({ bodyweight: [] }, NOW)).toBeNull()
    expect(latestWeightKg({ bodyweight: [{ d: '2026-06-01', w: 90, t: 1 }] }, NOW)).toBeNull()
    expect(latestWeightKg(null, NOW)).toBeNull()
  })
  it('drops a pace of its own that goes against the goal, and keeps one that fits', () => {
    const none = { kgPerWeek: undefined, pctPerWeek: undefined, taper: false }
    expect(checkInFor('gain', { kgPerWeek: -0.5, taper: false })).toEqual(none)
    expect(checkInFor('lose', { pctPerWeek: 0.25, taper: false })).toEqual(none)
    expect(checkInFor('gain', { kgPerWeek: 0, taper: false })).toEqual(none)
    expect(checkInFor('lose', { pctPerWeek: -0.7 })).toEqual({ pctPerWeek: -0.7 })
    expect(checkInFor('maintain', { kgPerWeek: -0.5 })).toEqual({ kgPerWeek: -0.5 })
    expect(checkInFor('gain', undefined)).toBeUndefined()
  })
  it('converts for the screen', () => {
    expect(weightUnitOf({ unit: 'lb' })).toBe('lb')
    expect(weightUnitOf({})).toBe('kg')
    expect(kgToUnit(80, 'lb')).toBe(176.4)
    expect(unitToKg(176.37, 'lb')).toBeCloseTo(80, 2)
  })
})
