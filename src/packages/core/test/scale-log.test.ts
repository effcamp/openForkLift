// Weigh-ins of our own scale and of openScale's history on their way into the log.
import { describe, expect, it } from 'vitest'
import {
  isDeleted,
  saidWith,
  scaleValues,
  takeIn,
  undoTaken,
  valuesHere,
  weighInsHere,
  type ScaleWeighIn,
  type WeighInLog
} from '../scale-log.ts'
import {
  addWeighIn,
  allReadings,
  editWeighIn,
  hashId,
  removeWeighIn,
  restoreWeighIn,
  sameWeighIn
} from '../weigh-ins.ts'
import { convertStateUnit } from '../units.ts'
import { instantAt } from '../time.ts'
import type { State } from '../model.ts'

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
/** As lib/health-read.ts makes them. */
const hubId = (t: number, d = DAY) => d + '.h' + hashId('hc|r' + t)
/** A weigh-in and its values as they came through the health hub (the app's lib/health-read.ts). */
function hub(log: WeighInLog, t: number, kg: number, values: Record<string, number> = {}): WeighInLog {
  const lb = log.unit === 'lb'
  const clock = new Date(t).toTimeString().slice(0, 5)
  addWeighIn(log, { d: DAY, at: clock, w: lb ? kg * 2.2046226218 : kg, t, id: hubId(t), src: 'hc' })
  for (const [k, v] of Object.entries(values))
    (log.bodyComp ??= {})['b' + k + t] = { k, t, v, d: DAY, src: 'hc', _ts: 1 }
  return log
}
const readings = (log: WeighInLog) => allReadings(log.bodyweight).map(r => [r.d, r.at, r.w, r.src])
/** What the hub has beside the weigh-ins. */
const hubs = (log: WeighInLog) => Object.fromEntries(Object.entries(log.bodyComp ?? {}).map(([k, v]) => [k, v?.v]))
const bodies = (log: WeighInLog) => allReadings(log.bodyweight).map(r => r.body)
const isOursAlready = (log: WeighInLog, at: { t: number; kg: number }) => weighInsHere(log)(at)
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
  const T = at('07:30')
  const id = 's' + T.toString(36)

  it('is one reading of its day, with all its values on it', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(T, 81.35, { fat: 20, ohm: 520 })])
    expect(got).toMatchObject({ completed: 0, known: 0, added: [{ kg: 81.35 }] })
    expect(log).toEqual({
      bodyweight: [
        {
          d: DAY,
          w: 81.4,
          t: T,
          src: 'scale',
          ins: [
            {
              id,
              d: DAY,
              at: '07:30',
              w: 81.4,
              t: T,
              src: 'scale',
              seen: { t: T, kg: 81.35 },
              body: { fat: 20, ohm: 520 }
            }
          ]
        }
      ]
    })
  })

  it('gets the resistance that came late, and is still one', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(T, 81.4, { bmr: 1700 })])
    const got = takeIn(log, [scale(T, 81.85, { bmr: 1701, fat: 20, ohm: 520 })])
    expect(got).toMatchObject({ added: [], completed: 1 })
    expect(readings(log)).toEqual([[DAY, '07:30', 81.9, 'scale']])
    expect(bodies(log)).toEqual([{ bmr: 1701, fat: 20, ohm: 520 }])
  })

  it('stands beside another one of the day', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(T, 81.4, { fat: 20 }), scale(at('07:33'), 81.9, { fat: 20.2 }), scale(at('21:00'), 82.3)])
    expect(readings(log).map(r => r[2])).toEqual([81.4, 81.9, 82.3])
    expect(log.bodyweight?.[0]?.w).toBe(81.4)
    expect(bodies(log)).toEqual([{ fat: 20 }, { fat: 20.2 }, undefined])
  })

  it('wins over the copy from the health hub, in place, and what the hub said twice goes', () => {
    const log = hub({}, at('07:32'), 81.4, { fat: 21, lean: 64 })
    takeIn(log, [scale(T, 81.5, { fat: 20, ohm: 520 })])
    expect(readings(log)).toEqual([[DAY, '07:32', 81.5, 'scale']])
    expect(allReadings(log.bodyweight)[0]?.id).toBe(hubId(at('07:32')))
    expect(bodies(log)).toEqual([{ fat: 20, ohm: 520 }])
    expect(hubs(log)).toEqual({ ['blean' + at('07:32')]: 64 })
  })

  it('leaves the values of another weigh-in of these minutes alone', () => {
    const log = hub({}, at('07:32'), 62, { fat: 30 })
    takeIn(log, [scale(T, 81.4, { fat: 20 })])
    expect(readings(log)).toHaveLength(2)
    expect(Object.values(hubs(log))).toEqual([30])
  })

  it('leaves a weight typed by hand alone and adds its values', () => {
    const log: WeighInLog = {}
    addWeighIn(log, { d: DAY, at: '07:31', w: 81.3 })
    expect(takeIn(log, [scale(T, 81.4, { fat: 20 })])).toMatchObject({ added: [], completed: 1 })
    expect(readings(log)).toEqual([[DAY, '07:31', 81.3, undefined]])
    expect(allReadings(log.bodyweight)[0]).toMatchObject({ seen: { t: T, kg: 81.4 }, body: { fat: 20 } })
    expect(takeIn(log, [scale(T, 81.4, { fat: 20 })])).toMatchObject({ added: [], known: 1 })
  })

  it('is written in pounds where the profile is, its values and what was measured in kg', () => {
    const log: WeighInLog = hub({ unit: 'lb' }, at('07:32'), 81.4)
    takeIn(log, [scale(T, 81.4, { water: 47.6 }), scale(at('21:00'), 80)])
    expect(readings(log)).toEqual([
      [DAY, '07:32', 179.5, 'scale'],
      [DAY, '21:00', 176.4, 'scale']
    ])
    expect(allReadings(log.bodyweight)).toMatchObject([
      { seen: { kg: 81.4 }, body: { water: 47.6 } },
      { seen: { kg: 80 } }
    ])
  })

  it('refuses what is no weigh-in', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(T, 4), scale(NaN, 80), scale(T, NaN)])
    expect(got.refused).toBe(3)
    expect(log).toEqual({})
  })

  it('changes nothing that was in the log in place', () => {
    const log = hub(hub({}, at('07:32'), 81.4, { fat: 21 }), at('21:00'), 82)
    removeWeighIn(log, DAY, hubId(at('21:00')))
    const [was, now] = [copy(log), { ...log }]
    takeIn(now, [scale(T, 81.5, { fat: 20 }), scale(at('21:00'), 82)], { again: true })
    expect(log).toEqual(was)
    expect(now).not.toEqual(was)
  })
})

describe('taking it back', () => {
  const taken = (log: WeighInLog, ...steps: ScaleWeighIn[][]) => {
    const before = copy(log)
    const all = steps.map(s => takeIn(log, s))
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
    expect(empty).toEqual({ bodyweight: [] })
  })

  it('takes the values off a typed one, whatever its weight is by now', () => {
    const log: WeighInLog = {}
    const typed = addWeighIn(log, { d: DAY, at: '07:31', w: 81.3, t: 1 })
    const got = takeIn(log, [scale(at('07:30'), 81.4, { fat: 20 })])
    editWeighIn(log, DAY, typed?.id ?? '', { w: 81 }, 2)
    undoTaken(log, got)
    expect(allReadings(log.bodyweight)).toEqual([{ id: typed?.id, d: DAY, at: '07:31', w: 81, t: 2 }])
  })

  it('keeps a weight that was corrected since', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [scale(at('07:30'), 81.4)])
    editWeighIn(log, DAY, got.readings[0]?.id ?? '', { w: 80 })
    undoTaken(log, got)
    expect(readings(log)).toEqual([[DAY, '07:30', 80, undefined]])
  })

  it('counts as deleted where that is asked for, so that no copy of it comes', () => {
    const log: WeighInLog = { unit: 'lb' }
    const T = at('07:30')
    undoTaken(log, takeIn(log, [scale(T, 81.35, { fat: 20 })]), T + MIN)
    expect(log).toMatchObject({ bodyweight: [], weighInsGone: { ['s' + T.toString(36)]: { t: T, kg: 81.35 } } })
    expect(isDeleted(log, { t: T, kg: 81.35 })).toBe(true)
    expect(takeIn(log, [old(T + 20_000, 81.4)])).toMatchObject({ added: [], removed: 1 })
    expect(valuesHere(log)('fat', T + 20_000)).toBe(true)
    expect(takeIn(log, [scale(T, 81.35)], { again: true }).added).toHaveLength(1)
    expect(log.weighInsGone).toEqual({})
  })

  it('puts the weight back in pounds after a switch', () => {
    let log: WeighInLog = hub({ unit: 'kg' }, at('07:32'), 81.3)
    const got = takeIn(log, [scale(at('07:30'), 81.5, { fat: 20 })])
    log = convertStateUnit(log as State, 'lb')
    expect(allReadings(log.bodyweight)[0]).toMatchObject({ w: 179.7, seen: { kg: 81.5 }, body: { fat: 20 } })
    undoTaken(log, got)
    expect(readings(log)).toEqual([[DAY, '07:32', 179.2, 'hc']])
  })
})

describe('what came after it', () => {
  const T = at('07:30')

  it('stays when it is taken back: what the scale said since, and a copy that was kept', () => {
    const log: WeighInLog = {}
    const got = takeIn(log, [old(T, 81.4, { fat: 21 })])
    takeIn(log, [scale(T + 60_000, 81.5, { fat: 20 })])
    undoTaken(log, got)
    expect(readings(log)).toEqual([[DAY, '07:30', 81.5, 'scale']])

    // The hub's weigh-in, filled by an import and then corrected by hand, keeps its value: not a second time in bodyComp.
    const other = hub({}, T, 81.4, { fat: 21 })
    const filled = takeIn(other, [old(T, 81.4, { fat: 21 })])
    editWeighIn(other, DAY, hubId(T), { w: 80 })
    undoTaken(other, filled)
    expect([bodies(other), hubs(other)]).toEqual([[{ fat: 21 }], {}])
  })

  it('stays away with a weigh-in that was deleted', () => {
    const log = hub({}, T, 81.4, { fat: 21 })
    const got = takeIn(log, [scale(T, 81.4, { fat: 20 })])
    removeWeighIn(log, DAY, hubId(T))
    expect(isDeleted(log, { t: T, kg: 81.4 })).toBe(true)
    undoTaken(log, got, T + MIN)
    expect([log.bodyweight, hubs(log)]).toEqual([[], {}])
  })

  it.each(['kg', 'lb'] as const)('typing it again corrects it and keeps what the scale said (%s)', unit => {
    const log: WeighInLog = { unit }
    takeIn(log, [scale(T, 81.4, { fat: 20 }), scale(at('19:00'), 82)])
    const lb = unit === 'lb' ? 2.2046226218 : 1
    addWeighIn(log, { d: DAY, at: '07:31', w: 81.3 * lb })
    expect(allReadings(log.bodyweight)).toHaveLength(2)
    expect(allReadings(log.bodyweight)[0]).toMatchObject({
      at: '07:31',
      w: Math.round(81.3 * lb * 10) / 10,
      seen: { t: T, kg: 81.4 },
      body: { fat: 20 }
    })
    expect(allReadings(log.bodyweight)[0]).not.toHaveProperty('src')
    // Another weight at that time is another one.
    addWeighIn(log, { d: DAY, at: '07:32', w: 60 * lb })
    expect(allReadings(log.bodyweight)).toHaveLength(3)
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
    expect(takeIn(log, list)).toMatchObject({ added: [], completed: 0, known: 4, readings: [], copies: [] })
    expect(log).toEqual(after)
  })

  it('gives what the hub brought its values, and each is there once', () => {
    const log = hub({}, at('07:30'), 81.4, { fat: 21 })
    const got = takeIn(log, list)
    expect(got.added.map(w => w.kg)).toEqual([84, 82])
    expect(bodies(log)).toEqual([
      { fat: 23, muscle: 41, ohm: 510 },
      { fat: 21.01, muscle: 42, ohm: 500, visceral: 8 },
      undefined
    ])
    expect(hubs(log)).toEqual({})
    expect(allReadings(log.bodyweight)[1]).toMatchObject({ id: hubId(at('07:30')), src: 'openscale' })
  })

  it('changes nothing of our own scale', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(at('07:30'), 81.5, { fat: 20, ohm: 520 })])
    takeIn(log, [old(at('07:30'), 81.4, { fat: 21, muscle: 42 })])
    expect(readings(log)).toEqual([[DAY, '07:30', 81.5, 'scale']])
    expect(bodies(log)).toEqual([{ fat: 20, ohm: 520, muscle: 42 }])
  })

  it('leaves out what was deleted in ForkLift, a whole day too', () => {
    const log: WeighInLog = {}
    takeIn(log, list)
    for (const { d, id } of allReadings(log.bodyweight).filter(r => r.at !== '07:30' || r.d !== DAY))
      removeWeighIn(log, d, id)
    expect(takeIn(log, list)).toMatchObject({ added: [], removed: 2 })
    // One from before that was noted for each.
    const deletedAt = (d: string) => (d === '2024-01-05' ? Date.now() : undefined)
    expect(takeIn({}, list, { deletedAt })).toMatchObject({ removed: 1 })
  })

  it('knows a weigh-in near midnight by its moment, not its day', () => {
    const t = at('23:59')
    const log: WeighInLog = {}
    addWeighIn(log, { d: '2026-03-11', at: '00:01', w: 81.4, t: t + 2 * MIN, id: 'h1', src: 'hc' })
    expect(takeIn(log, [old(t, 81.4)])).toMatchObject({ added: [], known: 1 })
  })

  it('takes years of it in a moment, also where the hub has all of it', () => {
    const years = Array.from({ length: 3000 }, (_, i) =>
      old(at('07:30', '2018-01-01') + i * 86_400_000, 80 + (i % 7) / 10, { fat: 20, ohm: 500 })
    )
    const log: WeighInLog = { bodyComp: Object.fromEntries(years.map(w => ['b' + w.t, { k: 'fat', t: w.t, v: 20 }])) }
    const from = performance.now()
    const got = takeIn(log, years)
    expect(got.added).toHaveLength(3000)
    expect(hubs(log)).toEqual({})
    expect(takeIn(log, years).known).toBe(3000)
    undoTaken(log, got)
    expect(Object.keys(hubs(log))).toHaveLength(3000)
    expect(performance.now() - from).toBeLessThan(6000)
  })
})

describe('the hub, after us', () => {
  const T = at('07:30')

  it('has nothing new to say about a weigh-in of ours, or one that was typed', () => {
    const log = hub({ unit: 'lb' }, at('21:00'), 82)
    takeIn(log, [scale(T, 81.4)])
    addWeighIn(log, { d: DAY, at: '12:00', w: 180 })
    expect(isOursAlready(log, { t: at('07:33'), kg: 81.4 })).toBe(true)
    expect(isOursAlready(log, { t: at('07:33'), kg: 83 })).toBe(false)
    expect(isOursAlready(log, { t: at('07:40'), kg: 81.4 })).toBe(false)
    expect(isOursAlready(log, { t: at('12:02'), kg: 81.6 })).toBe(true)
    expect(isOursAlready(log, { t: at('21:01'), kg: 82 })).toBe(false) // the hub's own
    expect(isOursAlready({}, { t: T, kg: 82 })).toBe(false)
  })

  it('has values of its own only where the weigh-in lacks them', () => {
    const log = hub({}, at('07:33'), 62)
    takeIn(log, [scale(T, 81.4, { fat: 20 })])
    const isHere = valuesHere(log)
    expect(isHere('fat', T + MIN)).toBe(true)
    expect(isHere('lean', T + MIN)).toBe(false)
    expect(isHere('fat', at('07:33'))).toBe(false) // that of the other one
    expect(isHere('fat', at('08:00'))).toBe(false)
  })
})

describe('what was measured stays known', () => {
  const T = at('07:30')
  const id = 's' + T.toString(36)

  it('of a copy of the hub that ours corrected', () => {
    const log = hub({}, T, 81.34999)
    expect(readings(log)[0]?.[2]).toBe(81.3)
    takeIn(log, [old(T, 81.35, { fat: 20 })])
    const after = copy(log)
    expect(takeIn(log, [old(T, 81.35, { fat: 20 })])).toMatchObject({ added: [], known: 1 })
    expect(log).toEqual(after)
    expect(takeIn(log, [scale(T + 3000, 81.4)]).added).toEqual([])
  })

  it('of one of ours that was corrected by hand, its values too', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(T, 81.4, { fat: 20 })])
    editWeighIn(log, DAY, id, { w: 80.9 })
    expect(isOursAlready(log, { t: T + MIN, kg: 81.4 })).toBe(true)
    expect(takeIn(log, [old(T - 2000, 81.4)]).added).toEqual([])
    editWeighIn(log, DAY, id, { d: '2026-03-08', at: '12:00', w: 80.9 })
    expect(isOursAlready(log, { t: T + MIN, kg: 81.4 })).toBe(true)
    expect(takeIn(log, [old(T, 81.4)]).added).toEqual([])
    expect(readings(log)).toEqual([['2026-03-08', '12:00', 80.9, undefined]])
    expect(bodies(log)).toEqual([{ fat: 20 }])
  })

  it('of one of the hub that was corrected, or deleted and put back', () => {
    const log = hub(hub({}, T, 81.4), at('19:00'), 82)
    editWeighIn(log, DAY, hubId(at('19:00')), { w: 81 })
    restoreWeighIn(log, removeWeighIn(log, DAY, hubId(T), at('20:00')))
    expect(takeIn(log, [old(T, 81.4), old(at('19:00'), 82)])).toMatchObject({ added: [], known: 2 })
  })

  it('in the time zone the phone was in then', () => {
    // Taken at 07:30 four hours further east: the same moment is another time of day here.
    const log: WeighInLog = {}
    addWeighIn(log, { d: DAY, at: '11:30', w: 81.4, t: T, id: 'h1', src: 'hc' })
    expect(takeIn(log, [old(T, 81.4)])).toMatchObject({ added: [], known: 1 })
  })
})

describe('one that was deleted', () => {
  const T = at('07:00')
  const evening = at('19:00')

  it('stays away in every copy, while the other of its day stays', () => {
    const log = hub(hub({}, T, 81.4), evening, 82)
    removeWeighIn(log, DAY, hubId(T))
    expect(takeIn(log, [old(T, 81.4, { fat: 20 }), old(evening, 82)])).toMatchObject({
      added: [],
      removed: 1,
      known: 1
    })
    const ours: WeighInLog = {}
    takeIn(ours, [scale(T, 81.4), scale(evening, 82)])
    removeWeighIn(ours, DAY, 's' + T.toString(36))
    expect(takeIn(ours, [old(T + 3000, 81.4)]).removed).toBe(1)
  })

  it('comes back when somebody asks for it', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(T, 81.4), scale(evening, 82)])
    removeWeighIn(log, DAY, 's' + T.toString(36))
    expect(takeIn(log, [scale(T, 81.4)], { again: true }).added).toHaveLength(1)
    expect(log.weighInsGone).toEqual({})
  })
})

describe('days from before readings', () => {
  it('each have their own values', () => {
    const [a, b] = [at('07:30', '2026-01-05'), at('07:30', '2026-01-06')]
    const log: WeighInLog = {
      bodyweight: [
        { d: '2026-01-05', w: 80, t: a },
        { d: '2026-01-06', w: 80.5, t: b }
      ]
    }
    takeIn(log, [old(a, 80, { fat: 20 }), old(b, 80.5, { fat: 25 })])
    expect(allReadings(log.bodyweight).map(r => [r.id, r.body])).toEqual([
      ['2026-01-05.0', { fat: 20 }],
      ['2026-01-06.0', { fat: 25 }]
    ])
  })
})

describe('whatever comes in whatever order', () => {
  // A small generator with a seed, so that a failure can be looked at.
  const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647

  // The scale, openScale's history, its copy in the hub and a weight typed from the display: one weigh-in.
  it('is one weigh-in in every order', () => {
    const T = at('07:30')
    const ways: Record<string, (log: WeighInLog) => void> = {
      scale: log => void takeIn(log, [scale(T, 80.35, { fat: 20 })]),
      openscale: log => void takeIn(log, [old(T + 2000, 80.4, { fat: 20.1, muscle: 43 })]),
      typed: log => void addWeighIn(log, { d: DAY, at: '07:31', w: log.unit === 'lb' ? 177.2 : 80.4 }),
      hub: log => {
        if (!weighInsHere(log)({ t: T + 1000, kg: 80.3 })) hub(log, T + 1000, 80.3)
      }
    }
    const orders = (left: string[]): string[][] =>
      left.length ? left.flatMap(x => orders(left.filter(y => y !== x)).map(o => [x, ...o])) : [[]]
    for (const unit of ['kg', 'lb'] as const)
      for (const order of orders(Object.keys(ways))) {
        const log: WeighInLog = { unit }
        for (const w of [...order, ...order]) ways[w]?.(log)
        const all = allReadings(log.bodyweight)
        expect(all, unit + ' ' + order.join(' ')).toHaveLength(1)
        expect(all[0]?.w).toBe(unit === 'lb' ? 177.2 : 80.4) // the typed one counts
        expect(Object.keys(all[0]?.body ?? {}).sort()).toEqual(['fat', 'muscle'])
      }
  })

  it('is there once, and Undo leaves nothing of it', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const next = dice(seed * 7919)
      const pick = (n: number) => Math.floor(next() * n)
      const log: WeighInLog = { unit: seed % 2 ? 'kg' : 'lb' }
      const some = (src: 'scale' | 'openscale') =>
        Array.from({ length: 1 + pick(5) }, () => ({
          t: at('07:00') + pick(24) * 20_000,
          kg: 80 + pick(12) * 0.05,
          src,
          values: next() < 0.5 ? { fat: 20 + pick(3), ohm: 500 + pick(3) } : {}
        }))
      for (let i = pick(3); i > 0; i--)
        hub(log, at('07:00') + pick(24) * 20_000, 80 + pick(12) * 0.05, { fat: 20 + pick(3) })
      takeIn(log, some('scale'))
      const list = some('openscale')
      const before = copy(log)
      const got = takeIn(log, list)
      const after = copy(log)
      const second = takeIn(log, list)
      expect(second.added, 'seed ' + seed).toEqual([])
      expect(readings(log), 'seed ' + seed).toEqual(readings(after))
      undoTaken(log, second)
      undoTaken(log, got)
      expect({ bodyComp: {}, ...log }, 'seed ' + seed).toEqual({ bodyComp: {}, ...before })
    }
  })
})

// Writing the clock onto a reading that says none would bring it back when it was deleted on another device meanwhile.
it('leaves the other weigh-ins of the day as they are, also one from before there was a time', () => {
  const before = { id: 'old', d: DAY, w: 81, t: at('06:00') }
  const log: WeighInLog = { unit: 'kg', bodyweight: [{ d: DAY, w: 81, t: before.t, ins: [before] }] }
  takeIn(log, [scale(at('19:00'), 80, { fat: 20 })])
  expect(log.bodyweight?.[0]?.ins).toEqual([before, expect.objectContaining({ at: '19:00', w: 80 })])
  // The same weigh-in from the scale is still found by when it was typed, and gets only what the scale said.
  takeIn(log, [scale(at('06:00') + 20_000, 81.1, { fat: 21 })])
  expect(log.bodyweight?.[0]?.ins?.[0]).toEqual({
    ...before,
    seen: { t: at('06:00') + 20_000, kg: 81.1 },
    body: { fat: 21 }
  })
})

describe('what was said with each weigh-in', () => {
  it('is on the one it came with, two on a day apart', () => {
    const log: WeighInLog = {}
    takeIn(log, [scale(at('07:00'), 80, { fat: 20, ohm: 500 }), scale(at('21:00'), 81, { fat: 21 })])
    const [morning, evening] = allReadings(log.bodyweight)
    const said = saidWith(log)
    expect(said.get(morning?.id ?? '')).toEqual({ values: { fat: 20, ohm: 500 }, hub: [] })
    expect(said.get(evening?.id ?? '')).toEqual({ values: { fat: 21 }, hub: [] })
  })
  it("a value of the health hub goes to the day's nearest one, which keeps its own", () => {
    const log = hub({}, at('07:00'), 80, { fat: 24, lean: 60 })
    addWeighIn(log, { d: DAY, at: '21:00', w: 81, id: 'typed' })
    log.bodyComp = {
      ...log.bodyComp,
      late: { k: 'fat', t: at('20:00'), v: 26, d: DAY, src: 'hc' },
      later: { k: 'fat', t: at('20:50'), v: 25, d: DAY, src: 'hc' },
      other: { k: 'fat', t: at('07:00', '2026-03-12'), v: 30, d: '2026-03-12', src: 'hc' }
    }
    const said = saidWith(log)
    expect(said.size).toBe(2)
    expect(said.get(hubId(at('07:00')))).toEqual({ values: { fat: 24, lean: 60 }, hub: ['fat', 'lean'] })
    expect(said.get('typed')).toEqual({ values: { fat: 25 }, hub: ['fat'] })
    const own: WeighInLog = {}
    takeIn(own, [scale(at('07:00'), 80, { fat: 20 })])
    own.bodyComp = { a: { k: 'fat', t: at('09:00'), v: 24, d: DAY, src: 'hc' } }
    expect([...saidWith(own).values()]).toEqual([{ values: { fat: 20 }, hub: [] }])
    own.bodyComp = { a: { k: 'lean', t: at('09:00'), v: 60, d: DAY, src: 'hc' } }
    expect([...saidWith(own).values()]).toEqual([{ values: { fat: 20, lean: 60 }, hub: ['lean'] }])
  })
  it('goes by the moment, also when the clock on the phone has changed since', () => {
    // Written in a zone five hours ahead: the clock times are of there, the moments are what they are.
    const log: WeighInLog = {}
    for (const [clock, there, fat] of [
      ['07:00', '12:00', 20],
      ['18:00', '23:00', 24]
    ] as const) {
      const t = at(clock)
      addWeighIn(log, { d: DAY, at: there, w: 80, t, id: clock, src: 'hc' })
      ;(log.bodyComp ??= {})[clock] = { k: 'fat', t, v: fat, d: DAY, src: 'hc' }
    }
    const said = saidWith(log)
    expect(['07:00', '18:00'].map(id => said.get(id)?.values.fat)).toEqual([20, 24])
  })
  it('of a deleted weigh-in goes to no other', () => {
    const log = hub({}, at('21:00'), 95, { fat: 34 })
    addWeighIn(log, { d: DAY, at: '07:00', w: 80, id: 'typed' })
    removeWeighIn(log, DAY, hubId(at('21:00')))
    expect(saidWith(log).size).toBe(0)
  })
  it('is nothing for a weight alone, or for what is broken', () => {
    expect(saidWith({}).size).toBe(0)
    expect(saidWith({ bodyweight: [{ d: DAY, w: 80 }], bodyComp: { a: undefined } }).size).toBe(0)
  })
})
