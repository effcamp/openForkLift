import { describe, expect, it } from 'vitest'
import { FAT_CLAMP, trendOf } from '../weight-trend.ts'

describe('the trend behind jumpy readings', () => {
  it('starts at the first reading and keeps its value over days without one', () => {
    expect(trendOf([undefined, 70, null, undefined])).toEqual([null, 70, 70, 70])
  })
  it('moves a tenth of the way a day, and catches up after a gap', () => {
    expect(trendOf([80, 81])[1]).toBeCloseTo(80.1, 5)
    expect(trendOf([80, undefined, undefined, 81])[3]).toBeCloseTo(80 + (1 - 0.9 ** 3), 5)
  })
  it('lets one wild reading count only so far', () => {
    expect(trendOf([80, 95])[1]).toBeCloseTo(80.2, 5)
    expect(trendOf([20, 22], FAT_CLAMP)[1]).toBeCloseTo(20.2, 5)
  })
})
