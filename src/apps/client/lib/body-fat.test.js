import { describe, expect, it } from 'vitest'
import { bodyFatDays, dateBodyComp, withinDaysOf } from './body-fat.ts'
import { instantAt } from '@forklift/core/time'

const at = (d, clock = '07:30') => instantAt(d, clock)
const weighIn = (d, clock) => ({ t: at(d, clock), d, y: 80 })
const scale = (...rs) => Object.fromEntries(rs.map(([d, clock, v, k = 'fat'], i) => ['b' + i, { k, t: at(d, clock), v }]))
/** As the chart of these weigh-ins has it. */
const bodyFatBeside = (log, ...rest) => withinDaysOf(log, bodyFatDays(log, ...rest))
const days = [weighIn('2026-03-01'), weighIn('2026-03-05'), weighIn('2026-03-10')]

describe('body fat beside the weigh-ins', () => {
  it('keeps to the days of the weigh-ins, both ends included', () => {
    const comp = scale(['2026-02-28', '23:50', 22], ['2026-03-01', '00:10', 21], ['2026-03-10', '23:50', 19], ['2026-03-11', '00:10', 18])
    expect(bodyFatBeside(days, [], comp).map(p => [p.d, p.y])).toEqual([['2026-03-01', 21], ['2026-03-10', 19]])
  })

  it('has the latest value also when it is later than the last weigh-in', () => {
    const comp = scale(['2026-03-10', '07:30', 19], ['2026-03-11', '08:00', 18])
    expect(bodyFatDays(days, [], comp).at(-1)).toEqual({ t: at('2026-03-11', '08:00'), d: '2026-03-11', y: 18 })
    expect(bodyFatDays(days, [{ d: '2026-03-12', bodyFat: 17 }], comp).at(-1)).toMatchObject({ d: '2026-03-12', y: 17 })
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

  it('keeps a reading on the day of the weigh-in it came with, after a change of time zone', () => {
    // Weighed late on the 5th where you were then; here that moment is already the 6th.
    const t = at('2026-03-06', '04:30')
    const ins = [{ id: 'a', at: '23:30', w: 80, t, src: 'health' }]
    const log = [weighIn('2026-03-01'), { ...weighIn('2026-03-05', '23:30'), ins }]
    expect(bodyFatBeside(log, [], { a: { k: 'fat', t: t + 2000, v: 20 } })).toEqual([{ t: log[1].t, d: '2026-03-05', y: 20 }])
    // a typed weigh-in's stamp is when it was typed, which says nothing of the reading's day
    const typed = [log[0], { ...log[1], ins: [{ ...ins[0], src: undefined }] }, weighIn('2026-03-09')]
    expect(bodyFatBeside(typed, [], { a: { k: 'fat', t, v: 20 } }).map(p => p.d)).toEqual(['2026-03-06'])
  })

  it('skips a reading with a moment no calendar has', () => {
    expect(bodyFatBeside(days, [], { a: { k: 'fat', t: 1e18, v: 20 } })).toEqual([])
  })

  it('is empty without weigh-ins or without body fat', () => {
    expect(bodyFatBeside([], [], scale(['2026-03-05', '07:30', 20]))).toEqual([])
    expect(bodyFatBeside(days, undefined, undefined)).toEqual([])
    expect(bodyFatBeside(days, [], scale(['2026-03-05', '07:30', 62, 'lean']))).toEqual([])
  })
})

describe('dateBodyComp', () => {
  it('gives each reading its day once: the weigh-in from the same step, else the day here', () => {
    const t = at('2026-03-06', '04:30')
    const had = { k: 'fat', t, v: 20, d: '2026-03-01', _ts: 1 }
    const S = {
      bodyweight: [{ d: '2026-03-05', w: 80, t, ins: [{ id: 'a', w: 80, t, src: 'hc' }] }],
      bodyComp: { a: { k: 'fat', t: t + 2000, v: 20, _ts: 1 }, b: { k: 'fat', t: at('2026-03-09'), v: 19, _ts: 1 }, c: had, d: null, e: { k: 'fat', t: 1e18, v: 20 } }
    }
    expect(dateBodyComp(S, 7)).toBe(2)
    expect(S.bodyComp.a).toEqual({ k: 'fat', t: t + 2000, v: 20, d: '2026-03-05', _ts: 7 })
    expect(S.bodyComp.b.d).toBe('2026-03-09')
    expect(S.bodyComp.c).toBe(had)
    expect(dateBodyComp(S, 8)).toBe(0)
    expect(dateBodyComp({}, 8)).toBe(0)
  })

  it('is the day the chart then uses', () => {
    expect(bodyFatBeside(days, [], { a: { k: 'fat', t: at('2026-03-06', '04:30'), v: 20, d: '2026-03-05' } }).map(p => p.d)).toEqual(['2026-03-05'])
  })
})
