// Weigh-ins of our own scale and of openScale's history on their way into the log.
import { describe, expect, it } from 'vitest'
import {
  isOursAlready,
  moveValues,
  removeWithValues,
  restoreWithValues,
  sameWeighIn,
  scaleValues,
  takeIn,
  undoTaken,
  type ScaleWeighIn,
  type WeighInLog
} from '../scale-log.ts'
import { addWeighIn, allReadings, editWeighIn, readingsOf } from '../weigh-ins.ts'
import { instantAt } from '../time.ts'

const DAY = '2026-03-10'
const at = (clock: string, d = DAY) => instantAt(d, clock)
const MIN = 60_000
const scale = (t: number, kg: number, values: ScaleWeighIn['values'] = {}): ScaleWeighIn => ({
  t,
  kg,
  src: 'scale',
  values
})
const old = (t: number, kg: number, values: ScaleWeighIn['values'] = {}): ScaleWeighIn => ({
  ...scale(t, kg, values),
  src: 'openscale'
})
/** A weigh-in and its values as they came through the health hub (the app's lib/health-read.ts). */
function hub(log: WeighInLog, t: number, kg: number, values: Record<string, number> = {}): WeighInLog {
  const lb = log.unit === 'lb'
  const clock = new Date(t).toTimeString().slice(0, 5)
  addWeighIn(log, { d: DAY, at: clock, w: lb ? kg * 2.2046226218 : kg, t, id: 'h' + t, src: 'hc' })
  for (const [k, v] of Object.entries(values))
    (log.bodyComp ??= {})['b' + k + t] = { k, t, v, d: DAY, src: 'hc', _ts: 1 }
  return log
}
const readings = (log: WeighInLog) => allReadings(log.bodyweight).map(r => [r.d, r.at, r.w, r.src])
const values = (log: WeighInLog) => Object.fromEntries(Object.entries(log.bodyComp ?? {}).map(([k, v]) => [k, v?.v]))
const copy = (log: WeighInLog) => JSON.parse(JSON.stringify(log)) as WeighInLog

describe('what is kept', () => {
  it('is every value but BMI, the water in kg, two places', () => {
    const body = { fat: 20.044, water: 58.5, muscle: 43.2, bone: 3.25, lean: 65.08, bmi: 24.69, bmr: 1732.5 }
    expect(scaleValues({ kg: 81.4, ohm: 520, body })).toEqual({
      fat: 20.04,
      water: 47.62,
      muscle: 43.2,
      bone: 3.25,
      lean: 65.08,
      bmr: 1732.5,
      ohm: 520
    })
  })

  it('leaves out what was not measured or what no body has', () => {
    expect(scaleValues({ kg: 81.4, ohm: 0 })).toEqual({})
    expect(scaleValues({ kg: 81.4, ohm: 520, body: { fat: 0.4, bone: 60, muscle: NaN } })).toEqual({ ohm: 520 })
  })
})

describe('the same weigh-in', () => {
  it('is minutes and a little weight apart', () => {
    const a = { t: at('07:30'), kg: 81.4 }
    expect(sameWeighIn(a, { t: a.t + 5 * MIN, kg: 81.6 })).toBe(true)
    expect(sameWeighIn(a, { t: a.t - 5 * MIN, kg: 81.2 })).toBe(true)
    expect(sameWeighIn(a, { t: a.t + 6 * MIN, kg: 81.4 })).toBe(false)
    expect(sameWeighIn(a, { t: a.t + MIN, kg: 81.65 })).toBe(false)
  })
})

describe('a weigh-in of our scale', () => {
  it('is a reading of its day, with one value each', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(at('07:30'), 81.35, { fat: 20, ohm: 520 })], { now: 5 })
    expect(got).toMatchObject({ completed: 0, known: 0, added: [{ kg: 81.35 }] })
    const id = 's' + at('07:30').toString(36)
    expect(readingsOf(log.bodyweight?.[0])).toEqual([{ id, at: '07:30', w: 81.4, t: at('07:30'), src: 'scale' }])
    expect(log.bodyComp).toEqual({
      [id + '-fat']: { k: 'fat', t: at('07:30'), v: 20, d: DAY, src: 'scale', _ts: 5 },
      [id + '-ohm']: { k: 'ohm', t: at('07:30'), v: 520, d: DAY, src: 'scale', _ts: 5 }
    })
  })

  it('gets the resistance that came late, and is still one', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(at('07:30'), 81.4, { bmr: 1700 })])
    const got = takeIn(log, [scale(at('07:30') + 8000, 81.45, { bmr: 1701, fat: 20, ohm: 520 })])
    expect(got).toMatchObject({ added: [], completed: 1 })
    expect(readings(log)).toEqual([[DAY, '07:30', 81.5, 'scale']])
    const id = 's' + at('07:30').toString(36)
    expect(values(log)).toMatchObject({ [id + '-bmr']: 1701, [id + '-fat']: 20, [id + '-ohm']: 520 })
  })

  it('stands beside another one of the day', () => {
    const log: WeighInLog = {}
    takeIn(log, [
      scale(at('07:30'), 81.4, { fat: 20 }),
      scale(at('07:33'), 81.9, { fat: 20.2 }),
      scale(at('21:00'), 82.3)
    ])
    expect(readings(log).map(r => r[2])).toEqual([81.4, 81.9, 82.3])
    expect(log.bodyweight?.[0]?.w).toBe(81.4)
    expect(Object.values(values(log))).toEqual([20, 20.2])
  })

  it('wins over the copy from the health hub, its values too, in place', () => {
    const log = hub({}, at('07:32'), 81.4, { fat: 21, bone: 3.2 })
    takeIn(log, [scale(at('07:30'), 81.5, { fat: 20, bone: 3.21, ohm: 520 })])
    expect(readings(log)).toEqual([[DAY, '07:32', 81.5, 'scale']])
    const t = at('07:32')
    expect(values(log)).toEqual({ ['bfat' + t]: 20, ['bbone' + t]: 3.2, ['h' + t + '-ohm']: 520 })
    expect(log.bodyComp?.['bfat' + t]).toMatchObject({ src: 'scale', t })
  })

  it('leaves a weight typed by hand alone and adds its values', () => {
    const log: WeighInLog = {}
    addWeighIn(log, { d: DAY, at: '07:31', w: 81.3 })
    expect(takeIn(log, [scale(at('07:30'), 81.4, { fat: 20 })])).toMatchObject({ added: [], completed: 1 })
    expect(readings(log)).toEqual([[DAY, '07:31', 81.3, undefined]])
    expect(Object.values(values(log))).toEqual([20])
  })

  it('is written in pounds where the profile is, its values in kg', () => {
    const log: WeighInLog = hub({ unit: 'lb' }, at('07:32'), 81.4)
    takeIn(log, [scale(at('07:30'), 81.4, { water: 47.6 }), scale(at('21:00'), 80)])
    expect(readings(log)).toEqual([
      [DAY, '07:32', 179.5, 'hc'],
      [DAY, '21:00', 176.4, 'scale']
    ])
    expect(Object.values(values(log))).toEqual([47.6])
  })

  it('refuses what is no weigh-in', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(at('07:30'), 4), scale(NaN, 80), scale(at('07:30'), NaN)])
    expect(got.refused).toBe(3)
    expect(log).toEqual({})
  })
})

describe('taking it back', () => {
  const taken = (log: WeighInLog, ...steps: ScaleWeighIn[][]) => {
    const before = copy(log)
    const all = steps.map(s => takeIn(log, s, { now: 5 }))
    expect(log).not.toEqual(before)
    for (const s of all.reverse()) undoTaken(log, s)
    return before
  }

  it('leaves the log as it was, and lets the same weigh-in come again', () => {
    const log = hub({}, at('21:00'), 82, { fat: 21 })
    const first = scale(at('07:30'), 81.4, { fat: 20 })
    const before = taken(log, [first], [{ ...first, values: { fat: 20.1, ohm: 520 } }])
    expect(log).toEqual(before)
    expect(takeIn(log, [first]).added).toHaveLength(1)
  })

  it('puts back what the hub had, and takes an only reading away with its day', () => {
    const log = hub({}, at('07:32'), 81.4, { fat: 21 })
    expect(log).toEqual(taken(log, [scale(at('07:30'), 81.5, { fat: 20, ohm: 520 })]))
    const empty: WeighInLog = {}
    taken(empty, [scale(at('07:30'), 81.5, { fat: 20 })])
    expect(empty).toEqual({ bodyweight: [], bodyComp: {} })
  })

  it('keeps a weight that was corrected since', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(at('07:30'), 81.4)])
    editWeighIn(log, DAY, got.readings[0]?.id ?? '', { w: 80 })
    undoTaken(log, got)
    expect(readings(log)).toEqual([[DAY, '07:30', 80, undefined]])
  })
})

describe("openScale's history", () => {
  const list = [
    old(at('07:30', '2024-01-05'), 84, { fat: 23, muscle: 41, ohm: 510 }),
    old(at('07:30'), 81.4, { fat: 21.01, muscle: 42, ohm: 500 }),
    old(at('07:31'), 81.4, { fat: 21.3, visceral: 8 }),
    old(at('21:00'), 82)
  ]

  it('comes in once, however often', () => {
    const log: WeighInLog = {}
    const first = takeIn(log, list)
    expect(first).toMatchObject({ completed: 1, known: 0 })
    expect(first.added).toHaveLength(3)
    const after = copy(log)
    expect(takeIn(log, list)).toMatchObject({ added: [], completed: 0, known: 4, readings: [], values: [] })
    expect(log).toEqual(after)
  })

  it('gives what the hub brought only what it lacks', () => {
    const log = hub({}, at('07:30'), 81.4, { fat: 21 })
    const before = copy(log)
    const got = takeIn(log, list)
    expect(got.added.map(w => w.kg)).toEqual([84, 82])
    expect(log.bodyweight?.find(b => b?.d === DAY)?.ins?.[0]).toEqual(before.bodyweight?.[0]?.ins?.[0])
    const id = 'h' + at('07:30')
    expect(values(log)).toMatchObject({
      ['bfat' + at('07:30')]: 21,
      [id + '-muscle']: 42,
      [id + '-ohm']: 500,
      [id + '-visceral']: 8
    })
  })

  it('changes nothing of our own scale', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(at('07:30'), 81.5, { fat: 20, ohm: 520 })])
    takeIn(log, [old(at('07:30'), 81.4, { fat: 21, muscle: 42 })])
    expect(readings(log)).toEqual([[DAY, '07:30', 81.5, 'scale']])
    expect(Object.values(values(log))).toEqual([20, 520, 42])
  })

  it('leaves out what was deleted in ForkLift', () => {
    const log: WeighInLog = {}
    takeIn(log, list)
    const evening = readingsOf(log.bodyweight?.[1]).at(-1)?.id ?? ''
    removeWithValues(log, DAY, evening)
    removeWithValues(log, '2024-01-05', readingsOf(log.bodyweight?.[0])[0]?.id ?? '')
    const deletedAt = (d: string) => (d === '2024-01-05' ? Date.now() : undefined)
    expect(takeIn(log, list, { deletedAt })).toMatchObject({ added: [], removed: 2 })
    expect(takeIn(log, list).added).toHaveLength(1)
  })

  it('finds body values of the hub without their weight', () => {
    const log: WeighInLog = { bodyComp: { b1: { k: 'fat', t: at('07:30'), v: 21, d: DAY, src: 'hc' } } }
    takeIn(log, [old(at('07:30'), 81.4, { fat: 21 })])
    expect(values(log)).toEqual({ b1: 21 })
  })

  it('knows a weigh-in near midnight by its moment, not its day', () => {
    const t = at('23:59')
    const log: WeighInLog = {}
    addWeighIn(log, { d: '2026-03-11', at: '00:01', w: 81.4, t: t + 2 * MIN, id: 'h1', src: 'hc' })
    expect(takeIn(log, [old(t, 81.4)])).toMatchObject({ added: [], known: 1 })
  })

  it('takes years of it in a moment', () => {
    const years = Array.from({ length: 3000 }, (_, i) =>
      old(at('07:30', '2018-01-01') + i * 86_400_000, 80 + (i % 7) / 10, { fat: 20, ohm: 500 })
    )
    const log: WeighInLog = {}
    const from = performance.now()
    expect(takeIn(log, years).added).toHaveLength(3000)
    expect(takeIn(log, years).known).toBe(3000)
    expect(performance.now() - from).toBeLessThan(4000)
  })
})

describe('a weigh-in changed by hand', () => {
  const log = (): WeighInLog => {
    const l = hub({}, at('21:00'), 82, { fat: 21 })
    takeIn(l, [scale(at('07:30'), 81.4, { fat: 20, ohm: 520 })])
    return l
  }
  const id = 's' + at('07:30').toString(36)

  it('goes with its values, and comes back with them', () => {
    const l = log()
    const undo = removeWithValues(l, DAY, id)
    expect(values(l)).toEqual({ ['bfat' + at('21:00')]: 21 })
    expect(restoreWithValues(l, undo)).toBe(true)
    expect(Object.values(values(l))).toEqual([21, 20, 520])
    expect(readings(l)).toHaveLength(2)
    expect(removeWithValues(l, DAY, 'nope')).toBeNull()
    expect(restoreWithValues(l, null)).toBe(false)
  })

  it('takes its values to another day', () => {
    const l = log()
    editWeighIn(l, DAY, id, { d: '2026-03-09', at: '08:00' })
    moveValues(l, id, '2026-03-09', '08:00')
    expect(l.bodyComp?.[id + '-fat']).toMatchObject({ d: '2026-03-09', t: at('08:00', '2026-03-09') })
  })
})

describe('the hub, after us', () => {
  it('has nothing new to say about a weigh-in of ours', () => {
    const log = hub({ unit: 'lb' }, at('21:00'), 82)
    takeIn(log, [scale(at('07:30'), 81.4)])
    expect(isOursAlready(log, { t: at('07:33'), kg: 81.4 })).toBe(true)
    expect(isOursAlready(log, { t: at('07:33'), kg: 83 })).toBe(false)
    expect(isOursAlready(log, { t: at('07:40'), kg: 81.4 })).toBe(false)
    expect(isOursAlready(log, { t: at('21:01'), kg: 82 })).toBe(false) // the hub's own
    expect(isOursAlready({}, { t: at('07:30'), kg: 82 })).toBe(false)
  })
})

describe('one that was deleted and put back', () => {
  it('is still known by the moment it was taken', () => {
    const log: WeighInLog = { unit: 'kg', bodyweight: [] }
    takeIn(log, [scale(at('07:00'), 80), scale(at('19:00'), 81)])
    const id = allReadings(log.bodyweight)[0]?.id ?? ''
    restoreWithValues(log, removeWithValues(log, DAY, id, at('20:00')), at('21:00'))
    expect(isOursAlready(log, { t: at('07:01'), kg: 80 })).toBe(true)
    expect(takeIn(log, [old(at('07:01'), 80)])).toMatchObject({ added: [], known: 1 })
  })
})
