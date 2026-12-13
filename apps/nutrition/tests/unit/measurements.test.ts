import { describe, expect, it } from 'vitest'
import { navyBodyFat, waistToHeight } from '@/lib/measurements'

describe('tape maths', () => {
  it('Navy body fat matches the published formula for a man and a woman', () => {
    expect(navyBodyFat('male', 178, { neck: 38, waist: 86 })).toBeCloseTo(17.2, 0)
    expect(navyBodyFat('female', 165, { neck: 32, waist: 72, hips: 98 })).toBeCloseTo(27.4, 0)
  })
  it('says nothing when it cannot know', () => {
    expect(navyBodyFat('female', 165, { neck: 32, waist: 72 })).toBeNull() // women need hips
    expect(navyBodyFat('other', 170, { neck: 35, waist: 80, hips: 95 })).toBeNull()
    expect(navyBodyFat('male', undefined, { neck: 38, waist: 86 })).toBeNull()
    expect(navyBodyFat('male', 178, { neck: 40, waist: 39 })).toBeNull() // a typo, not a body
  })
  it('waist to height', () => {
    expect(waistToHeight(85, 180)).toBe(0.47)
    expect(waistToHeight(undefined, 180)).toBeNull()
  })
})
