import { describe, expect, it } from 'vitest'
import { FAT_CLAMP, trendAlong, trendOf, WEIGHT_CLAMP } from '../weight-trend.ts'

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
  it('follows a real change after months off, and still not all of a wild reading after two days', () => {
    const back = trendOf([90, ...Array<null>(180).fill(null), 80, 80])
    expect(back.at(-1)).toBeCloseTo(80, 5)
    expect(trendOf([80, null, 95])[2]).toBeCloseTo(80 + 0.19 * 80 * WEIGHT_CLAMP * (8 / 7), 5)
  })
})

describe('trendAlong', () => {
  it('is the trend on the day of each reading, gaps and clock changes counted in days', () => {
    const at = ['2026-03-07', '2026-03-08', '2026-03-11', '2026-03-12']
    const v = [80, 82, 81, 79]
    const days = trendOf([80, 82, null, null, 81, 79])
    expect(trendAlong(at.map((d, i) => ({ d, v: v[i] ?? 0 })))).toEqual([days[0], days[1], days[4], days[5]])
    expect(trendAlong([])).toEqual([])
  })
})
