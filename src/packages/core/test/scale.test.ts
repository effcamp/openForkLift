import { describe, expect, it } from 'vitest'
import { lastWeighIn, ownWeightRange, scalePerson, whoseWeight } from '../scale.ts'

describe('who the values are worked out for', () => {
  it('takes height, year of birth and sex from the profile', () => {
    expect(scalePerson({ sex: 'female', birthYear: 1990, heightCm: 165 }, 2026)).toEqual({
      person: { male: false, age: 36, heightCm: 165 },
      missing: []
    })
    expect(scalePerson({ sex: 'other', calcAs: 'male', birthYear: 1990, heightCm: 165 }, 2026).person?.male).toBe(true)
  })

  it('says what is missing, and then gives nobody', () => {
    expect(scalePerson({}, 2026)).toEqual({ person: null, missing: ['height', 'birthYear', 'sex'] })
    expect(scalePerson({ sex: 'male', birthYear: 1990 }, 2026)).toEqual({ person: null, missing: ['height'] })
    expect(scalePerson({ sex: 'other', birthYear: 1990, heightCm: 170 }, 2026).missing).toEqual(['calcAs'])
    expect(scalePerson({ sex: 'male', birthYear: 2026, heightCm: 0 }, 2026).missing).toEqual(['height', 'birthYear'])
    expect(scalePerson({ sex: 'x', birthYear: NaN, heightCm: '180' }, 2026).missing).toHaveLength(3)
  })
})

describe('somebody else on the scale', () => {
  const day = '2026-03-10'
  it('is a weight far from the last weigh-in', () => {
    const log = [{ d: '2026-03-09', w: 80 }]
    for (const kg of [76, 80, 84]) expect(whoseWeight(kg, log, 'kg', day)).toBe('own')
    for (const kg of [62, 75.5, 84.5, 100]) expect(whoseWeight(kg, log, 'kg', day)).toBe('other')
  })

  it('allows more the longer ago that was, up to a point', () => {
    expect(ownWeightRange(0)).toBe(4)
    expect(ownWeightRange(20)).toBe(7)
    expect(ownWeightRange(365)).toBe(10)
    expect(ownWeightRange(-3)).toBe(4)
    expect(whoseWeight(74, [{ d: '2026-02-01', w: 80 }], 'kg', day)).toBe('own')
    expect(whoseWeight(74, [{ d: '2026-03-08', w: 80 }], 'kg', day)).toBe('other')
  })

  it('reads pounds as pounds', () => {
    expect(whoseWeight(80, [{ d: day, w: 176.4 }], 'lb', day)).toBe('own')
    expect(whoseWeight(80, [{ d: day, w: 176.4 }], 'kg', day)).toBe('other')
  })

  it('goes by the newest day that has a weight, in whatever order they are', () => {
    const log = [
      { d: '2026-03-01', w: 80 },
      { d: '2025-01-01', w: 95 },
      { d: '2026-03-09', w: null },
      null,
      { d: 'x', w: 40 }
    ]
    expect(whoseWeight(81, log, 'kg', day)).toBe('own')
    expect(whoseWeight(95, log, 'kg', day)).toBe('other')
  })

  it('goes by the last weigh-in of that day, not by its morning', () => {
    const ins = [
      { id: 'a', at: '06:24', w: 70 },
      { id: 'b', at: '19:05', w: 80.4 }
    ]
    expect(lastWeighIn([{ d: day, w: 70, ins }], 'kg')).toEqual({ d: day, kg: 80.4 })
    expect(whoseWeight(80.5, [{ d: day, w: 70, ins }], 'kg', day)).toBe('own')
  })

  it('cannot tell without a weigh-in', () => {
    expect(whoseWeight(62, [], 'kg', day)).toBe('unknown')
    expect(whoseWeight(62, undefined, undefined, day)).toBe('unknown')
    expect(lastWeighIn([], 'kg')).toBeNull()
  })
})
