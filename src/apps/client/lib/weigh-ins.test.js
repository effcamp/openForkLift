// #859: several weigh-ins a day, each with its time; one value per day for everything that reads it.
import { describe, expect, it } from 'vitest'
import {
  addWeighIn, allReadings, cleanTime, dailyModeOf, dailyValue, dayOf, defaultTimeFor, editWeighIn, readingAt, readingsOf,
  removeWeighIn, restoreWeighIn, settleAll, timeOf, wasRemoved,
} from '@forklift/core/weigh-ins'
import { weeklyWeights, weightRate, weighInAt } from '@forklift/core/bodyweight'
import { bodyCSV, csvCounts } from './export-csv.ts'
import { convertStateUnit } from '@forklift/core/units'

const clone = v => JSON.parse(JSON.stringify(v))
const ms = (d, hm) => new Date(`${d}T${hm}:00`).getTime()
const day = (S, d) => S.bodyweight.find(b => b.d === d)

describe('times', () => {
  it('reads and writes local HH:MM', () => {
    expect(cleanTime('7:05')).toBe('07:05')
    expect(cleanTime('23:59:30')).toBe('23:59')
    for (const bad of ['24:00', '12:60', '', null, 'noon']) expect(cleanTime(bad)).toBeNull()
    const t = new Date(2026, 9, 28, 6, 4).getTime()
    expect([dayOf(t), timeOf(t)]).toEqual(['2026-10-28', '06:04'])
    expect(readingAt('2026-10-28', '06:04')).toBe(t)
    expect(new Date(readingAt('2026-10-28', null)).getHours()).toBe(12)
  })

  // The day and the time are the clock where the weigh-in was made: a late one stays on its
  // evening, whatever the time zone, and is never moved by the zone the app is opened in later.
  it('keeps a late-evening weigh-in on its own day', () => {
    const S = { bodyweight: [] }
    const late = new Date(2026, 9, 27, 23, 50).getTime()
    addWeighIn(S, { d: dayOf(late), at: timeOf(late), w: 81, t: late })
    expect(S.bodyweight.map(b => [b.d, b.ins[0].at])).toEqual([['2026-10-27', '23:50']])
  })

  it('starts the sheet on now today, else the day\'s first time, else 08:00', () => {
    const S = { bodyweight: [{ d: '2026-10-20', w: 80, t: 1, ins: [{ id: 'a', at: '06:40', w: 80, t: 1 }] }, { d: '2026-10-21', w: 80, t: 1 }] }
    const now = new Date(2026, 9, 28, 19, 5).getTime()
    expect(defaultTimeFor(S, '2026-10-28', '2026-10-28', now)).toBe('19:05')
    expect(defaultTimeFor(S, '2026-10-20', '2026-10-28', now)).toBe('06:40')
    expect(defaultTimeFor(S, '2026-10-21', '2026-10-28', now)).toBe('08:00')
    expect(defaultTimeFor(S, '2026-10-22', '2026-10-28', now)).toBe('08:00')
  })
})

describe('a day\'s readings and its one value', () => {
  const S = () => {
    const s = { bodyweight: [] }
    addWeighIn(s, { d: '2026-10-28', at: '21:30', w: 81.4, t: 3 })
    addWeighIn(s, { d: '2026-10-28', at: '07:10', w: 80.2, t: 2 })
    addWeighIn(s, { d: '2026-10-28', at: '13:00', w: 80.9, t: 4 })
    return s
  }

  it('sorts them by time and takes the first (morning) one by default', () => {
    const s = S()
    expect(readingsOf(day(s, '2026-10-28')).map(r => r.at)).toEqual(['07:10', '13:00', '21:30'])
    expect(day(s, '2026-10-28')).toMatchObject({ w: 80.2, t: 4 })
    expect(s.bodyweight).toHaveLength(1)
  })

  it.each([['first', 80.2], ['avg', 80.83], ['last', 81.4]])('%s gives %s', (mode, w) => {
    const s = S()
    s.bwDaily = mode
    settleAll(s)
    expect(day(s, '2026-10-28').w).toBe(w)
    expect(dailyValue(readingsOf(day(s, '2026-10-28')), mode)).toBe(w)
  })

  it('reads an old day as one reading without a time, or the time it was typed on its day', () => {
    expect(readingsOf({ d: '2026-10-28', w: 80, t: 5, src: 'hc' })).toEqual([{ id: '2026-10-28.0', d: '2026-10-28', at: null, w: 80, t: 5, src: 'hc' }])
    expect(readingsOf({ d: '2026-10-28', w: 80, t: ms('2026-10-28', '07:42') })[0].at).toBe('07:42')
    expect(readingsOf({ d: '2026-10-28' })).toEqual([])
  })

  it('reads anything unknown as the default mode', () => {
    expect(dailyModeOf({})).toBe('first')
    expect(dailyModeOf({ bwDaily: 'median' })).toBe('first')
    expect(dailyModeOf({ bwDaily: 'avg' })).toBe('avg')
  })

  it('corrects the weigh-in at the same time instead of adding one, and refuses no weight', () => {
    const s = S()
    addWeighIn(s, { d: '2026-10-28', at: '07:10', w: 80, t: 9 })
    expect(readingsOf(day(s, '2026-10-28')).map(r => [r.at, r.w])).toEqual([['07:10', 80], ['13:00', 80.9], ['21:30', 81.4]])
    expect(addWeighIn(s, { d: '2026-10-28', at: '08:00', w: 0 })).toBeNull()
    expect(addWeighIn(s, { d: 'today', at: '08:00', w: 80 })).toBeNull()
  })

  it('lists every reading of the log, oldest first', () => {
    const s = S()
    addWeighIn(s, { d: '2026-10-27', at: null, w: 82, t: 1 })
    expect(allReadings(s.bodyweight).map(r => [r.d, r.at, r.w])).toEqual([
      ['2026-10-27', null, 82], ['2026-10-28', '07:10', 80.2], ['2026-10-28', '13:00', 80.9], ['2026-10-28', '21:30', 81.4],
    ])
  })
})

describe('edit, delete and Undo of one weigh-in', () => {
  const base = () => {
    const s = { bodyweight: [] }
    addWeighIn(s, { d: '2026-10-28', at: '07:10', w: 80.2, t: 10, id: 'am' })
    addWeighIn(s, { d: '2026-10-28', at: '21:30', w: 81.4, t: 11, id: 'pm' })
    return s
  }

  it('deletes one, leaving the day with the rest and what it was of', () => {
    const s = base()
    const before = clone(day(s, '2026-10-28'))
    const undo = removeWeighIn(s, '2026-10-28', 'am', 20)
    expect(day(s, '2026-10-28')).toMatchObject({ w: 81.4, t: 11 })
    expect(readingsOf(day(s, '2026-10-28')).map(r => r.id)).toEqual(['pm'])
    expect(s.weighInsGone).toEqual({ am: { t: readingAt('2026-10-28', '07:10'), kg: 80.2, _ts: 20 } })
    expect(restoreWeighIn(s, undo)).toBe(true)
    // As it was, its time included: that it is back is the sync's to tell.
    expect(day(s, '2026-10-28')).toEqual(before)
    expect(s.weighInsGone).toEqual({})
    expect(restoreWeighIn(s, undo)).toBe(false)
  })

  it('deleting the last one takes the day, and Undo brings it back', () => {
    const s = { bodyweight: [{ d: '2026-10-28', w: 80, t: 5 }] }
    const undo = removeWeighIn(s, '2026-10-28', '2026-10-28.0', 20)
    expect(s.bodyweight).toEqual([])
    expect(s.weighInsGone).toEqual({ '2026-10-28.0': { _ts: 20 } }) // no telling when that was
    restoreWeighIn(s, undo)
    expect(s.bodyweight).toEqual([{ d: '2026-10-28', w: 80, t: 5, ins: [{ id: '2026-10-28.0', d: '2026-10-28', w: 80, t: 5 }] }])
  })

  it('edits the weight and the time, and moves one to another day, as the same reading', () => {
    const s = base()
    editWeighIn(s, '2026-10-28', 'pm', { w: 81, at: '20:15' }, 40)
    expect(readingsOf(day(s, '2026-10-28')).map(r => [r.id, r.at, r.w, r.t])).toEqual([['am', '07:10', 80.2, 10], ['pm', '20:15', 81, 40]])
    editWeighIn(s, '2026-10-28', 'am', { d: '2026-10-27' }, 50)
    expect(s.bodyweight.map(b => [b.d, b.w, b.ins.map(r => [r.id, r.d])])).toEqual([['2026-10-27', 80.2, [['am', '2026-10-27']]], ['2026-10-28', 81, [['pm', '2026-10-28']]]])
    expect(s.weighInsGone).toBeUndefined()
  })

  it('keeps what a scale measured when that is corrected, and what else it said, whatever the unit', () => {
    const t = ms('2026-10-28', '07:10')
    const s = { unit: 'lb', bodyweight: [] }
    addWeighIn(s, { d: '2026-10-28', at: '07:10', w: 176.4, t, id: 's1', src: 'scale', seen: { t: t + 30_000, kg: 80.05 }, body: { fat: 21.4, water: 45.1 } })
    addWeighIn(s, { d: '2026-10-28', at: '21:10', w: 178.6, t: ms('2026-10-28', '21:10'), id: 'h1', src: 'hc', sid: 'x' })
    editWeighIn(s, '2026-10-28', 's1', { w: 175, at: '07:00' }, 40)
    editWeighIn(s, '2026-10-28', 'h1', { w: 178 }, 40)
    const [a, b] = day(s, '2026-10-28').ins
    expect(a).toEqual({ id: 's1', d: '2026-10-28', at: '07:00', w: 175, t: 40, seen: { t: t + 30_000, kg: 80.05 }, body: { fat: 21.4, water: 45.1 } })
    expect(b).toMatchObject({ w: 178, seen: { t: ms('2026-10-28', '21:10') } })
    expect(b.seen.kg).toBeCloseTo(81.01, 2)
    const kg = convertStateUnit({ ...s, unit: 'lb' }, 'kg')
    expect(kg.bodyweight[0].ins[0]).toMatchObject({ w: 79.4, seen: { kg: 80.05 }, body: { water: 45.1 } })
    // Deleted: the moment and the weight as measured, which another app's copy has as well.
    removeWeighIn(s, '2026-10-28', 's1', 50)
    expect(s.weighInsGone.s1).toEqual({ t: t + 30_000, kg: 80.05, _ts: 50 })
    expect(wasRemoved(s, { t: t + 4 * 60_000, kg: 80.2 })).toBe(true)
    expect(wasRemoved(s, { t: t + 4 * 60_000, kg: 80.4 })).toBe(false)
    expect(wasRemoved(s, { t: t + 6 * 60_000, kg: 80.05 })).toBe(false)
  })

  it('an old day keeps its reading, also as it was when it gets another beside it', () => {
    const s = { bodyweight: [{ d: '2026-10-20', w: 80, t: 5, src: 'hc' }] }
    editWeighIn(s, '2026-10-20', '2026-10-20.0', { w: 79.6, at: '07:00' }, 60)
    expect(s.bodyweight).toEqual([{ d: '2026-10-20', w: 79.6, t: 60, ins: [{ id: '2026-10-20.0', d: '2026-10-20', at: '07:00', w: 79.6, t: 60, seen: { t: 5, kg: 80 } }] }])
    const typed = { bodyweight: [{ d: '2026-10-28', w: 80, t: ms('2026-10-28', '07:00') }] }
    addWeighIn(typed, { d: '2026-10-28', at: '06:00', w: 81, t: 9, id: 'x' })
    // An edit of the one that is new only: the other may be deleted elsewhere meanwhile, and stays so.
    const [old] = typed.bodyweight[0].ins
    expect(old).toEqual({ id: '2026-10-28.0', d: '2026-10-28', w: 80, t: ms('2026-10-28', '07:00') })
    expect(readingsOf(typed.bodyweight[0]).map(r => [r.id, r.at])).toEqual([['x', '06:00'], ['2026-10-28.0', '07:00']])
  })
})

describe('everything that reads one value per day', () => {
  // Three weeks, a morning and an evening weigh-in each day: the evening one 1 kg up.
  const S = mode => {
    const s = { bwDaily: mode, bodyweight: [] }
    for (let i = 0; i < 21; i++) {
      const d = dayOf(new Date(2026, 9, 1 + i, 12).getTime())
      addWeighIn(s, { d, at: '07:00', w: 85 - i * 0.1, t: i * 2 + 1 })
      addWeighIn(s, { d, at: '21:00', w: 86 - i * 0.1, t: i * 2 + 2 })
    }
    return s
  }
  const now = new Date(2026, 9, 21, 22).getTime()

  it('weekly means and the trend go by the day\'s value, one point per day', () => {
    const first = S('first'), avg = S('avg'), last = S('last')
    expect(weightRate(first.bodyweight, { now })).toMatchObject({ enough: true, n: 21 })
    expect(weightRate(first.bodyweight, { now }).perWeek).toBeCloseTo(-0.7, 5)
    expect(weightRate(avg.bodyweight, { now }).mean - weightRate(first.bodyweight, { now }).mean).toBeCloseTo(0.5, 5)
    expect(weightRate(last.bodyweight, { now }).mean - weightRate(first.bodyweight, { now }).mean).toBeCloseTo(1, 5)
    expect(weeklyWeights(first.bodyweight, 1).reduce((n, w) => n + w.n, 0)).toBe(21)
  })

  it('puts a day on the chart at the time of the weigh-in its value is', () => {
    const s = S('last')
    expect(new Date(weighInAt(s.bodyweight[0])).getHours()).toBe(21)
    expect(new Date(weighInAt(S('first').bodyweight[0])).getHours()).toBe(7)
    expect(new Date(weighInAt(S('avg').bodyweight[0])).getHours()).toBe(12)
  })

  it('converts every reading with the unit', () => {
    const lb = convertStateUnit(S('first'), 'lb')
    expect(lb.bodyweight[0].ins.map(r => r.w)).toEqual([187.4, 189.6])
    expect(lb.bodyweight[0].w).toBe(187.4)
  })
})

describe('CSV', () => {
  it('writes a row per weigh-in with its time, the day\'s measurements on its first row, and counts them', () => {
    const s = { unit: 'kg', bodyweight: [{ d: '2026-10-27', w: 82, t: 1 }], measurements: [{ d: '2026-10-28', waist: 90, t: 1 }] }
    addWeighIn(s, { d: '2026-10-28', at: '21:30', w: 81.4, t: 3 })
    addWeighIn(s, { d: '2026-10-28', at: '07:10', w: 80.2, t: 2 })
    const lines = bodyCSV(s).trim().split(/\r?\n/)
    expect(lines.slice(1)).toEqual(['2026-10-27,82,', '2026-10-28 07:10,80.2,90', '2026-10-28 21:30,81.4,'])
    expect(csvCounts(s).weighIns).toBe(3)
  })
})
