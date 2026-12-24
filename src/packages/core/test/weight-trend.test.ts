import { describe, expect, it } from 'vitest'
import { FAT_CLAMP, trendAlong, trendOf, WEIGHT_CLAMP } from '../weight-trend.ts'
import { addDays } from '../time.ts'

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
    const days = trendOf([80, 82, null, null, 81, 79], WEIGHT_CLAMP, 80.5)
    expect(trendAlong(at.map((d, i) => ({ d, v: v[i] ?? 0 })))).toEqual([days[0], days[1], days[4], days[5]])
    expect(trendAlong([])).toEqual([])
  })
  it('begins at the middle of the first week, so an odd first morning draws no climb', () => {
    const on = (vs: number[], every = 1) => trendAlong(vs.map((v, i) => ({ d: addDays('2026-03-01', i * every), v })))
    const line = on([78.5, 80.2, 79.8, 80, 80.3, 79.7, 80.1, 80, 79.9, 80.2])
    expect(line[0]).toBeCloseTo(80, 5)
    for (const y of line) expect(Math.abs(y - 80)).toBeLessThan(0.2)
    // A week later is no beginning any more: who weighs in once a week starts at the first.
    expect(on([80, 79, 78], 7)[0]).toBe(80)
    expect(on([80])).toEqual([80])
    // A day without a weight has no say in it.
    const gap = [80, null, 80].map((v, i) => ({ d: addDays('2026-03-01', i), v }))
    expect(trendAlong(gap)).toEqual([80, 80, 80])
  })
})
