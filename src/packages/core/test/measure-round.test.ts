// The guided round of measurements (#552): what the tries come to, what is due, stopping and going on, and that an app
// that is not updated yet loses nothing of it.
import { describe, expect, it } from 'vitest'
import {
  dueSpots,
  isRoundOver,
  isScheduled,
  lastBefore,
  moveRound,
  nextOpen,
  pickSpots,
  resultOf,
  roundSpots,
  saveTries,
  skipSpot,
  SPOT_KEYS,
  triesOf,
  wantsMore,
  withSchedule,
  type RoundState
} from '../measure-round.ts'
import {
  enabledMeasurementFields,
  FLEXED_ARM_FIELDS,
  measurementSeries,
  measurementValue,
  normalizeMeasurementsState,
  type MeasurementEntry
} from '../measurements.ts'
import { normalizeMeasurementsState as savedByOldApp } from './fixtures/measurements-v1.6.1.ts'

const DAY = '2026-12-24'
const FLEXED = 'other:upperArmFlexedLeft'
let ids = 0
const save = (S: RoundState, key: string, tries: number[], day = DAY, now = 5000) =>
  saveTries(S, day, key, tries, { now, newId: () => 'new' + ++ids })
const day = (d: string, values: Record<string, unknown>): MeasurementEntry => ({
  id: d,
  d,
  t: 1,
  other: [],
  ...values
})
const value = (S: RoundState, key: string, d = DAY) =>
  measurementValue(
    S.measurements?.find(e => e.d === d),
    key
  )

describe('what the tries come to', () => {
  it('one stands as it is, two are averaged, of three the middle one counts', () => {
    expect(resultOf([])).toBeNull()
    expect(resultOf([84.2])).toBe(84.2)
    expect(resultOf([84.2, 84.7])).toBe(84.5)
    expect(resultOf([84.2, 90, 84.8])).toBe(84.8)
  })
  it('a third is asked for only when two are more than 1 cm apart', () => {
    expect(wantsMore([])).toBe(true)
    expect(wantsMore([84.2])).toBe(true)
    expect(wantsMore([84.2, 85.2])).toBe(false) // exactly 1 cm, whatever the floating point says
    expect(wantsMore([84.2, 85.3])).toBe(true)
    expect(wantsMore([84.2, 90, 84.8])).toBe(false)
  })
})

describe('a round', () => {
  it('has 14 spots, left before right', () => {
    expect(SPOT_KEYS).toHaveLength(14)
    for (const k of SPOT_KEYS.filter(x => x.endsWith('Left')))
      expect(SPOT_KEYS[SPOT_KEYS.indexOf(k) + 1]).toBe(k.replace('Left', 'Right'))
  })
  it('is saved spot by spot, skipped and gone on with', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['waist', 'neck', FLEXED], 1)
    expect(roundSpots(S, DAY).map(s => [s.key, s.state])).toEqual([
      ['neck', 'open'],
      ['waist', 'open'],
      [FLEXED, 'open']
    ])
    skipSpot(S, DAY, 'neck', 2)
    save(S, FLEXED, [38.4, 38.6])
    expect(roundSpots(S, DAY).map(s => s.state)).toEqual(['skipped', 'open', 'done'])
    // goes round to the one left open before it
    expect(nextOpen(roundSpots(S, DAY), FLEXED)).toBe('waist')
    save(S, 'waist', [84.2])
    expect(nextOpen(roundSpots(S, DAY), 'waist')).toBeNull()
    expect(S.measurements).toHaveLength(1)
    expect([value(S, 'waist'), value(S, FLEXED), value(S, 'neck')]).toEqual([84.2, 38.5, null])
    expect(triesOf(S, DAY, FLEXED)).toEqual([38.4, 38.6])
    // picking again takes back what was skipped, and keeps what was measured
    pickSpots(S, DAY, SPOT_KEYS, 3)
    expect(roundSpots(S, DAY).filter(s => s.state === 'done')).toHaveLength(2)
    expect(roundSpots(S, DAY).filter(s => s.state === 'skipped')).toEqual([])
  })
  it('goes into the entry that the day has, and keeps what is in it', () => {
    const S: RoundState = { measurements: [day(DAY, { bodyFat: 18, note: 'morning' })] }
    pickSpots(S, DAY, ['waist'], 1)
    save(S, 'waist', [84])
    expect(S.measurements).toHaveLength(1)
    expect(S.measurements?.[0]).toMatchObject({ id: DAY, bodyFat: 18, note: 'morning', waist: 84, t: 5000 })
  })
  it('two entries of one day become the one that is shown', () => {
    const S: RoundState = {
      measurements: [
        { ...day(DAY, { waist: 80 }), id: 'a', t: 1 },
        { ...day(DAY, { hips: 95 }), id: 'b', t: 2 }
      ]
    }
    pickSpots(S, DAY, ['waist'], 1)
    save(S, 'waist', [84])
    expect(S.measurements).toHaveLength(1)
    expect([value(S, 'waist'), value(S, 'hips')]).toEqual([84, 95])
  })
  it('a value that was corrected in the form counts, not the tries behind the one before', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['waist'], 1)
    save(S, 'waist', [84, 84.4])
    Object.assign(S.measurements?.[0] ?? {}, { waist: 82 })
    expect(triesOf(S, DAY, 'waist')).toEqual([82])
    Object.assign(S.measurements?.[0] ?? {}, { waist: null })
    expect(triesOf(S, DAY, 'waist')).toEqual([])
    expect(roundSpots(S, DAY)[0]?.state).toBe('open')
  })
  it('a try taken back leaves the spot open, and no empty entry', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['waist', 'neck'], 1)
    save(S, 'waist', [84])
    save(S, 'waist', [])
    expect(S.measurements).toEqual([])
    expect(roundSpots(S, DAY).map(s => s.state)).toEqual(['open', 'open'])
    save(S, 'waist', [84])
    save(S, 'neck', [38])
    save(S, 'waist', [])
    expect([value(S, 'waist'), value(S, 'neck')]).toEqual([null, 38])
  })
  it('a skip takes no value away', () => {
    const S: RoundState = { measurements: [day(DAY, { waist: 84 })] }
    pickSpots(S, DAY, ['waist'], 1)
    skipSpot(S, DAY, 'waist', 2)
    expect(roundSpots(S, DAY)[0]?.state).toBe('done')
  })
  it('goes along when its day is moved, and away when it is deleted', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['waist'], 1)
    moveRound(S, DAY, '2026-12-23')
    expect(Object.keys(S.measureRounds ?? {})).toEqual(['2026-12-23'])
    moveRound(S, '2026-12-23', null)
    expect(S.measureRounds).toEqual({})
  })
})

describe('a round and the clock', () => {
  const HOUR = 3_600_000
  it('goes on past midnight, and is over the next morning', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['waist'], 1000)
    expect(isRoundOver(S, DAY, DAY, 1000 + 9 * HOUR)).toBe(false)
    expect(isRoundOver(S, DAY, '2026-12-25', 1000 + HOUR)).toBe(false)
    expect(isRoundOver(S, DAY, '2026-12-25', 1000 + 3 * HOUR)).toBe(true)
  })
  it('that was deleted on another device meanwhile still holds what is measured then', () => {
    const S: RoundState = {}
    pickSpots(S, DAY, ['neck', 'waist'], 1)
    moveRound(S, DAY, null)
    save(S, 'waist', [84])
    skipSpot(S, DAY, 'neck', 3)
    expect(roundSpots(S, DAY).map(s => [s.key, s.state])).toEqual([
      ['neck', 'skipped'],
      ['waist', 'done']
    ])
  })
})

describe('what is due', () => {
  it('is all of it the first time, and there is no last value then', () => {
    expect(dueSpots({}, DAY)).toEqual(SPOT_KEYS)
    expect(lastBefore({}, 'waist', DAY)).toBeNull()
  })
  it('is the waist after two weeks and the rest after four, a few days early included', () => {
    const all = Object.fromEntries(SPOT_KEYS.filter(k => !k.startsWith('other:')).map(k => [k, 40]))
    const other = FLEXED_ARM_FIELDS.map(f => ({ id: f.key.slice(6), name: f.label, value: 38 }))
    const S: RoundState = { measurements: [day('2026-12-01', { ...all, other })] }
    expect(dueSpots(S, '2026-12-12')).toEqual(['waist'])
    expect(dueSpots(S, '2026-12-15')).toEqual(['waist'])
    expect(dueSpots(S, '2026-12-26')).toHaveLength(14)
    // nothing is due: whoever starts one anyway gets all of it
    expect(dueSpots(S, '2026-12-03')).toHaveLength(14)
  })
  it('leaves out what is switched off in the form', () => {
    expect(dueSpots({ measurementEnabled: ['waist', 'hips'] }, DAY)).toEqual(['waist', 'hips'])
  })
  it('leaves out one side that is switched off, also when the other is due', () => {
    const S: RoundState = {
      measurementEnabled: ['waist', 'forearmLeft'],
      measurements: [day('2026-12-20', { forearmLeft: 29 })]
    }
    expect(dueSpots(S, DAY)).toEqual(['waist'])
    expect(dueSpots(S, '2027-01-20')).toEqual(['waist', 'forearmLeft'])
  })
  it('the last value is the one before the day of the round, not its own', () => {
    const S: RoundState = { measurements: [day('2026-12-01', { waist: 85 }), day(DAY, { waist: 84 })] }
    expect(lastBefore(S, 'waist', DAY)).toEqual({ d: '2026-12-01', value: 85 })
  })
})

describe('the schedule', () => {
  it('is the waist every 2 weeks and the rest every 4, beside what is set already', () => {
    const S = { checkinReminder: { on: false, items: { weight: { every: 7 }, neck: { every: 7 } } } }
    const items = withSchedule(S, ['neck', 'waist', FLEXED], DAY)
    expect(items).toEqual({
      weight: { every: 7 },
      neck: { every: 7 },
      waist: { every: 14, since: DAY },
      [FLEXED]: { every: 28, since: DAY }
    })
    expect(isScheduled(S, ['neck'])).toBe(false) // the switch is off
    expect(isScheduled({ checkinReminder: { on: true, items } }, ['neck', 'waist'])).toBe(true)
    expect(isScheduled({ checkinReminder: { on: true, items } }, ['hips'])).toBe(false)
  })
})

describe('the flexed upper arms', () => {
  it('are in the form beside the relaxed ones, and go with them until somebody says otherwise', () => {
    const keys = (S: RoundState) => enabledMeasurementFields(S).map(f => f.key)
    expect(keys({}).slice(5, 9)).toEqual(['upperArmLeft', 'upperArmRight', ...FLEXED_ARM_FIELDS.map(f => f.key)])
    expect(keys({ customMeasurements: [{ id: FLEXED.slice(6), name: 'x', enabled: false }] })).not.toContain(FLEXED)
    expect(keys({ measurementEnabled: ['waist'] })).toEqual(['waist'])
    const on = [{ id: FLEXED.slice(6), name: 'x', enabled: true }]
    expect(keys({ measurementEnabled: ['waist'], customMeasurements: on })).toEqual(['waist', FLEXED])
  })
  it('leave the other days as they are with their first reading', () => {
    const S: RoundState = { measurements: [day('2026-12-01', { waist: 85 }), day('2026-11-01', { waist: 86 })] }
    normalizeMeasurementsState(S)
    const before = structuredClone(S.measurements)
    save(S, FLEXED, [38])
    save(S, FLEXED.replace('Left', 'Right'), [38.4])
    expect(S.measurements?.slice(0, 2)).toEqual(before)
  })
  it('are not switched on by being measured', () => {
    const S: RoundState = { measurementEnabled: ['waist'] }
    save(S, FLEXED, [38])
    expect(enabledMeasurementFields(S).map(f => f.key)).toEqual(['waist'])
  })
  it('are charted in the unit for lengths, whatever unit an older app gave them', () => {
    const inches: RoundState = {
      customMeasurements: [{ id: FLEXED.slice(6), name: 'x', enabled: true, unit: 'in' }],
      measurements: [day(DAY, { other: [{ id: FLEXED.slice(6), name: 'x', value: 38.1, unit: 'in' }] })]
    }
    expect(measurementSeries(inches, FLEXED).map(p => p.y)).toEqual([38.1])
    const S: RoundState = { measureUnit: 'in' }
    save(S, FLEXED, [38.1])
    expect(measurementSeries(S, FLEXED).map(p => p.y)).toEqual([15])
  })
})

// v1.6.1 builds every day anew from the fields it knows, at each save of its measurements screen, and what it makes of a
// day it edits is what the server keeps.
describe('an app that is not updated yet', () => {
  const newer = (): RoundState => {
    const S: RoundState = {}
    pickSpots(S, DAY, SPOT_KEYS, 1)
    save(S, 'waist', [84.2, 84.6])
    save(S, FLEXED, [38.4, 38.8])
    return S
  }
  it('would drop a new built-in field from every day: why the flexed arms are kept as custom ones', () => {
    const S = { measurements: [day(DAY, { waist: 84, upperArmFlexedLeft: 38 })] }
    savedByOldApp(S)
    expect(S.measurements[0]).toMatchObject({ waist: 84 })
    expect(S.measurements[0]).not.toHaveProperty('upperArmFlexedLeft')
  })
  it('keeps the flexed arms, the tries and what was skipped when it saves another day', () => {
    const S = newer()
    skipSpot(S, DAY, 'neck', 2)
    const before = structuredClone(S)
    const old = savedByOldApp({ ...S, measurements: [...(S.measurements ?? []), day('2026-12-25', { waist: 84 })] })
    expect(old.measurements?.[0]).toEqual(before.measurements?.[0])
    expect(old.measureRounds).toEqual(before.measureRounds)
    expect(old.customMeasurements).toEqual(before.customMeasurements)
    expect(triesOf(old, DAY, FLEXED)).toEqual([38.4, 38.8])
  })
  it('knows what they are called, and nothing changes when this one saves after it', () => {
    const old = savedByOldApp(newer())
    expect(old.customMeasurements).toEqual([{ id: FLEXED.slice(6), name: 'Left upper arm, flexed', enabled: true }])
    const again = normalizeMeasurementsState(structuredClone(old))
    expect(again).toEqual(old)
  })
})
