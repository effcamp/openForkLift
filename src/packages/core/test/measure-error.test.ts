// Whether a spot changed, or whether the tape alone may have made the difference (#552).
import { describe, expect, it } from 'vitest'
import { bandOf, changeBetween, ENOUGH_REPEATS, errorOf } from '../measure-error.ts'
import { saveTries, SPOT_KEYS, type RoundState } from '../measure-round.ts'
import { MEASUREMENT_FIELDS, type MeasurementEntry } from '../measurements.ts'

const [A, B] = ['2026-09-01', '2026-12-01']
const typed = (d: string, values: Record<string, unknown>): MeasurementEntry => ({
  id: d,
  d,
  t: 1,
  other: [],
  ...values
})
const rounds = (days: Record<string, Record<string, number[]>>): RoundState => {
  const S: RoundState = {}
  for (const [d, spots] of Object.entries(days))
    for (const [key, tries] of Object.entries(spots)) saveTries(S, d, key, tries, { now: 1, newId: () => d })
  return S
}
/** `n` rounds in 2025 with these two tries at a spot. */
const practice = (n: number, key: string, tries: number[]): Record<string, Record<string, number[]>> =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`2025-03-${String(i + 1).padStart(2, '0')}`, { [key]: tries }])
  )

describe('with the general figures', () => {
  it('two typed waists have to differ by almost 6 cm', () => {
    const S = { measurements: [typed(A, { waist: 90 }), typed(B, { waist: 85 })] }
    expect(changeBetween(S, 'waist', A, B)).toMatchObject({ cm: -5, limit: 5.8, beyond: false, own: false })
    const more = { measurements: [typed(A, { waist: 90 }), typed(B, { waist: 84.1 })] }
    expect(changeBetween(more, 'waist', A, B)).toMatchObject({ cm: -5.9, beyond: true })
  })
  it('exactly the error is not more than it', () => {
    const S = { measurements: [typed(A, { waist: 90 }), typed(B, { waist: 84.2 })] }
    expect(changeBetween(S, 'waist', A, B)).toMatchObject({ cm: -5.8, limit: 5.8, beyond: false })
  })
  it('measured twice says more than once, and a third try no more than two', () => {
    const limit = (tries: number[]) =>
      changeBetween(rounds({ [A]: { waist: tries }, [B]: { waist: tries } }), 'waist', A, B)?.limit
    expect([limit([90]), limit([90, 90]), limit([90, 92, 90])]).toEqual([5.8, 4.5, 4.5])
  })
  it('a value corrected in the form counts as one try', () => {
    const S = rounds({ [A]: { waist: [90, 90] }, [B]: { waist: [90, 90] } })
    for (const e of S.measurements ?? []) if (e.d === B) e.waist = 86
    const c = changeBetween(S, 'waist', A, B)
    expect(c?.limit).toBeGreaterThan(4.5)
    expect(c?.limit).toBeLessThan(5.8)
  })
  it('every spot of the round and every length of the form has them', () => {
    for (const key of [...SPOT_KEYS, ...MEASUREMENT_FIELDS.filter(f => !f.kind).map(f => f.key)])
      expect(errorOf({}, key), key).toMatchObject({ own: false })
  })
})

describe('with somebody’s own tries', () => {
  const steady = [88, 88.4]
  it('they count once there are enough', () => {
    const few = rounds({ ...practice(ENOUGH_REPEATS - 1, 'waist', steady) })
    expect(errorOf(few, 'waist')).toMatchObject({ hand: 1.9, own: false })
    const enough = rounds({ ...practice(ENOUGH_REPEATS, 'waist', steady) })
    expect(errorOf(enough, 'waist')?.own).toBe(true)
    expect(errorOf(enough, 'waist')?.hand).toBeCloseTo(0.283, 3)
  })
  it('a steady hand sees a smaller change, though never below what a day does', () => {
    const S = rounds({
      ...practice(ENOUGH_REPEATS, 'waist', [88, 88]),
      [A]: { waist: [90, 90] },
      [B]: { waist: [87.4, 87.4] }
    })
    expect(changeBetween(S, 'waist', A, B)).toMatchObject({ cm: -2.6, limit: 2.5, beyond: true, own: true })
  })
  it('an unsteady hand needs a larger one than the general figure says', () => {
    const S = rounds({ ...practice(ENOUGH_REPEATS, 'waist', [86, 92]), [A]: { waist: [90] }, [B]: { waist: [83] } })
    expect(changeBetween(S, 'waist', A, B)).toMatchObject({ cm: -7, beyond: false, own: true })
  })
  it('left and right count together, another spot does not', () => {
    const both = Object.fromEntries(
      Object.entries(practice(5, 'calfLeft', [38, 38.2])).map(([d, v]) => [d, { ...v, calfRight: [37.8, 38] }])
    )
    const S = rounds(both)
    expect(errorOf(S, 'calfLeft')?.own).toBe(true)
    expect(errorOf(S, 'calfRight')?.own).toBe(true)
    expect(errorOf(S, 'thighLeft')?.own).toBe(false)
  })
  it('the latest ones count, not how somebody began', () => {
    const later = Array.from({ length: 20 }, (_, i) => [
      `2026-05-${String(i + 1).padStart(2, '0')}`,
      { waist: [88, 88.2] }
    ])
    const S = rounds({
      ...practice(20, 'waist', [84, 92]),
      ...Object.fromEntries(later as [string, Record<string, number[]>][])
    })
    expect(errorOf(S, 'waist')?.hand).toBeCloseTo(0.141, 3)
  })
  it('works for the flexed arms, which are kept as custom fields', () => {
    const key = 'other:upperArmFlexedLeft'
    expect(changeBetween(rounds({ [A]: { [key]: [36, 36] }, [B]: { [key]: [36.8, 36.8] } }), key, A, B)).toMatchObject({
      cm: 0.8,
      beyond: false
    })
  })
})

it('a day that is still in several entries is one day', () => {
  const S = {
    measurements: [typed(A, { waist: 97 }), typed(B, { neck: 38 }), { ...typed(B, { waist: 88 }), id: 'browser', t: 2 }]
  }
  expect(changeBetween(S, 'waist', A, B)).toMatchObject({ cm: -9, beyond: true })
})

describe('nothing to say', () => {
  it('about a single value, a day without one, or the same day', () => {
    const S = { measurements: [typed(A, { waist: 90 }), typed(B, { neck: 38 })] }
    expect(changeBetween(S, 'waist', A, B)).toBeNull()
    expect(changeBetween(S, 'waist', A, A)).toBeNull()
    expect(changeBetween({}, 'waist', A, B)).toBeNull()
  })
  it('about body fat, blood pressure and one’s own fields, whose error nobody knows', () => {
    for (const key of ['bodyFat', 'bpSys', 'bpDia', 'pulse', 'other:cm1', 'other:waist', 'nonsense'])
      expect(errorOf({}, key), key).toBeNull()
  })
})

it('where two bands touch, the days don’t differ by more than the error', () => {
  const S = rounds({ [A]: { waist: [90, 90] }, [B]: { waist: [87] } })
  const e = errorOf(S, 'waist')
  if (!e) throw new Error('no error')
  const touching = bandOf(S, 'waist', A, e) + bandOf(S, 'waist', B, e)
  expect(touching).toBeLessThanOrEqual((changeBetween(S, 'waist', A, B)?.limit ?? 0) + 0.05)
  expect(touching).toBeGreaterThan(4.5)
})
