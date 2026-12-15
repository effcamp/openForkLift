import { describe, expect, it } from 'vitest'
import { bodyFatBeside } from './body-fat.ts'
import { instantAt } from './time.ts'

const at = (d, clock = '07:30') => instantAt(d, clock)
const weighIn = (d, clock) => ({ t: at(d, clock), d, y: 80 })
const scale = (...rs) => Object.fromEntries(rs.map(([d, clock, v, k = 'fat'], i) => ['b' + i, { k, t: at(d, clock), v }]))
const days = [weighIn('2026-03-01'), weighIn('2026-03-05'), weighIn('2026-03-10')]

describe('bodyFatBeside', () => {
  it('keeps to the days of the weigh-ins, both ends included', () => {
    const comp = scale(['2026-02-28', '23:50', 22], ['2026-03-01', '00:10', 21], ['2026-03-10', '23:50', 19], ['2026-03-11', '00:10', 18])
    expect(bodyFatBeside(days, [], comp).map(p => [p.d, p.y])).toEqual([['2026-03-01', 21], ['2026-03-10', 19]])
  })

  it('puts a reading at the moment of the weigh-in of its day', () => {
    const got = bodyFatBeside(days, [], scale(['2026-03-05', '21:00', 20], ['2026-03-07', '09:00', 19.5]))
    expect(got).toEqual([
      { t: at('2026-03-05'), d: '2026-03-05', y: 20 },
      { t: at('2026-03-07', '09:00'), d: '2026-03-07', y: 19.5 }
    ])
  })

  it('takes the reading nearest the weigh-in, and the first on a day without one', () => {
    const comp = scale(['2026-03-05', '06:00', 25], ['2026-03-05', '07:31', 20], ['2026-03-05', '22:00', 23], ['2026-03-06', '07:00', 19], ['2026-03-06', '20:00', 24])
    expect(bodyFatBeside(days, [], comp).map(p => p.y)).toEqual([20, 19])
  })

  it('lets a typed value win on its day, and skips entries without one', () => {
    const typed = [{ d: '2026-03-05', bodyFat: 18 }, { d: '2026-03-06', waist: 84, bodyFat: null }, { d: '2026-04-01', bodyFat: 17 }]
    const got = bodyFatBeside(days, typed, scale(['2026-03-05', '07:30', 20], ['2026-03-06', '07:30', 19]))
    expect(got.map(p => [p.d, p.y])).toEqual([['2026-03-05', 18], ['2026-03-06', 19]])
    expect(got[0].t).toBe(at('2026-03-05'))
  })

  it('is empty without weigh-ins or without body fat', () => {
    expect(bodyFatBeside([], [], scale(['2026-03-05', '07:30', 20]))).toEqual([])
    expect(bodyFatBeside(days, undefined, undefined)).toEqual([])
    expect(bodyFatBeside(days, [], scale(['2026-03-05', '07:30', 62, 'lean']))).toEqual([])
  })
})
