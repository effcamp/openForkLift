// openScale's measurements as ForkLift keeps them. What its provider really sends is OpenScaleReadTest.java's.
import { describe, expect, it } from 'vitest'
import { fromOpenScale, openScaleStatus, type OpenScaleHistory } from './openscale.ts'

const T = 1_772_000_000_000
const KEPT = [
  'weight',
  'body_fat',
  'water',
  'muscle',
  'lbm',
  'bone',
  'bmr',
  'visceral_fat',
  'impedance',
  'waist',
  'comment'
]
const names: OpenScaleHistory['names'] = { 'builtin.bmi': { name: 'bmi', derived: true } }
for (const name of KEPT) names['builtin.' + name] = { name: name.toUpperCase(), derived: false }
const of = (...weighIns: OpenScaleHistory['weighIns']): OpenScaleHistory => ({ weighIns, names })

describe('from openScale', () => {
  it('takes every value over under our name and in our unit', () => {
    const got = fromOpenScale(
      of({
        t: T,
        values: {
          'builtin.weight': [80, 'kg'],
          'builtin.bmi': [24.7, ''],
          'builtin.body_fat': [20.5, '%'],
          'builtin.water': [55, '%'],
          'builtin.muscle': [43.2, '%'],
          'builtin.lbm': [63.6, 'kg'],
          'builtin.bone': [3.2, 'kg'],
          'builtin.bmr': [1732, 'kcal'],
          'builtin.visceral_fat': [8, ''],
          'builtin.impedance': [520, 'Ohm']
        }
      })
    )
    expect(got).toEqual({
      weighIns: [
        {
          t: T,
          kg: 80,
          src: 'openscale',
          values: { fat: 20.5, water: 44, muscle: 43.2, lean: 63.6, bone: 3.2, bmr: 1732, visceral: 8, ohm: 520 }
        }
      ],
      without: 0,
      left: []
    })
  })

  it('knows a value that openScale was told to keep in the other unit', () => {
    const values = {
      'builtin.weight': [80, 'kg'],
      'builtin.body_fat': [16, 'kg'],
      'builtin.water': [44, 'kg'],
      'builtin.muscle': [36, 'kg']
    } satisfies OpenScaleHistory['weighIns'][number]['values']
    expect(fromOpenScale(of({ t: T, values })).weighIns[0]?.values).toEqual({ fat: 20, water: 44, muscle: 45 })
  })

  it('says what stays behind, and leaves out what has no weight', () => {
    const got = fromOpenScale(
      of(
        { t: T + 1, values: { 'builtin.weight': [80, 'kg'], 'builtin.waist': [90, 'cm'], 'builtin.comment': [0, ''] } },
        { t: T, values: { 'builtin.weight': [79, 'kg'], 'builtin.bmi': [24, ''], 'builtin.body_fat': [0, '%'] } },
        { t: T, values: { 'builtin.waist': [90, 'cm'] } },
        { t: T, values: { 'builtin.weight': [3, 'kg'] } }
      )
    )
    expect(got.weighIns.map(w => [w.t, w.kg, w.values])).toEqual([
      [T, 79, {}],
      [T + 1, 80, {}]
    ])
    expect(got).toMatchObject({ without: 2, left: ['Comment', 'Waist'] })
  })

  it('is not there in a browser', async () => {
    expect(await openScaleStatus()).toEqual({ there: false, permission: 'ask' })
  })
})
