// The daily-form check-in (lib/daily-form.ts): what it stores, and when it asks.
import { describe, it, expect } from 'vitest'
import {
  WRONG, FINE, offerCheckin, readForm, formOf, formDays, checkinMode, withForm, openDay, isAnswered, allGood, tapAllGood, tapThing, tapSleep,
  tapSpot, addAnswers, addSleepHours, keptHours, wasOn, noteSwitch,
} from './daily-form.ts'
import { newDayForm } from './profile-records.ts'

describe('reading and storing a check-in', () => {
  it('keeps 1 to 5 answers and drops anything else', () => {
    const none = { energy: null, fresh: null, calm: null, lighter: null, sleepHours: null, sleepTapped: null, where: [], freshAt: null }
    expect(readForm({ sleep: 3, energy: 9, fresh: 0, calm: '2', lighter: 'nap', sleepHours: '7', sleepTapped: 1 })).toEqual({ ...none, sleep: 3 })
    // The names from before #487 are not read: such a day is turned round where it comes in (lib/new-days.ts).
    expect(readForm({ sleep: 2, sore: 4, stress: 1 })).toEqual({ ...none, sleep: 2 })
    expect(readForm({ _ts: 5 })).toBeNull()
    expect(readForm(null)).toBeNull()
  })
  it('writes a stamped entry per day, and an empty answer clears the day', () => {
    let map = withForm({}, '2026-11-06', { sleep: 2, energy: 2, lighter: 'load' }, 100)
    expect(map['2026-11-06']).toEqual({ sleep: 2, energy: 2, lighter: 'load', _ts: 100 })
    map = withForm(map, '2026-11-06', {}, 200)
    expect(map['2026-11-06']).toEqual({ _ts: 200 })
    expect(formOf({ dayForm: map }, '2026-11-06')).toBeNull()
  })
  it('keeps the hours measured beside the sleep answer, and whether it was tapped', () => {
    const d = '2026-11-06'
    const stored = f => withForm({}, d, f, 1)[d]
    // Filled in from the hours by an app from before #631: read as it is beside an answer, and none by itself.
    expect(stored({ energy: 3, sleep: 5, sleepHours: 7.4, sleepTapped: false })).toEqual({ energy: 3, sleep: 5, sleepHours: 7.4, sleepTapped: false, _ts: 1 })
    expect(stored({ sleep: 5, sleepHours: 7.4, sleepTapped: false })).toEqual({ _ts: 1 })
    expect(stored({ sleep: 1, sleepHours: 7.4, sleepTapped: true })).toEqual({ sleep: 1, sleepHours: 7.4, sleepTapped: true, _ts: 1 })
    // Taken back: the hours stay, and there is no answer to say anything of.
    expect(stored({ sleep: null, energy: 3, sleepHours: 7.4, sleepTapped: true })).toEqual({ energy: 3, sleepHours: 7.4, _ts: 1 })
    expect(stored({ sleep: 3, sleepHours: null, sleepTapped: true })).toEqual({ sleep: 3, sleepTapped: true, _ts: 1 })
    expect(stored({ sleepHours: 7.4 })).toEqual({ _ts: 1 })
    expect(formOf({ dayForm: { [d]: { sleep: 4, _ts: 1 } } }, d)).toMatchObject({ sleep: 4, sleepHours: null, sleepTapped: null })
  })
  it('keeps the lighter session of a day from before #549, also when the day is answered again', () => {
    const map = { '2026-11-06': { energy: 1, lighter: 'sets', _ts: 1 } }
    const form = formOf({ dayForm: map }, '2026-11-06')
    expect(form.lighter).toBe('sets')
    expect(withForm(map, '2026-11-06', addAnswers(form, tapThing(form, 'calm')), 2)['2026-11-06']).toMatchObject({ energy: 1, calm: 1, lighter: 'sets' })
  })
  it('lists the answered days oldest first', () => {
    const S = { dayForm: { '2026-10-31': { sleep: 5, sleepTapped: false, sleepHours: 8, _ts: 1 }, '2026-11-02': { energy: 4, _ts: 1 }, '2026-11-01': { sleep: 5, _ts: 1 }, '2026-11-03': { _ts: 1 } } }
    expect(formDays(S).map(d => d.d)).toEqual(['2026-11-01', '2026-11-02'])
  })
})

describe('where it is sore', () => {
  const d = '2026-11-06'
  const stored = f => withForm({}, d, f, 9)[d]
  it('is kept beside sore and meh, top to bottom, with when it was said', () => {
    expect(stored({ fresh: 1, where: ['quads', 'nose', 'shoulders', 'quads'], freshAt: 7 })).toEqual({ fresh: 1, where: ['shoulders', 'quads'], freshAt: 7, _ts: 9 })
    expect(stored({ fresh: 3, freshAt: 7 })).toEqual({ fresh: 3, freshAt: 7, _ts: 9 })
    expect(stored({ fresh: 5, where: ['quads'], freshAt: 7 })).toEqual({ fresh: 5, freshAt: 7, _ts: 9 })
    expect(stored({ sleep: 3, where: ['quads'], freshAt: 7 })).toEqual({ sleep: 3, _ts: 9 })
  })
  it('goes when it is not sore any more, and stays while something else is tapped', () => {
    const sore = tapSpot(tapSpot(tapThing(openDay(null, null), 'fresh', 1), 'quads'), 'chest')
    expect(sore).toMatchObject({ fresh: 1, where: ['chest', 'quads'], freshAt: 1 })
    expect(tapSpot(sore, 'quads')).toMatchObject({ where: ['chest'], freshAt: 1 })
    expect(tapThing(sore, 'calm', 5)).toMatchObject({ calm: 1, where: ['chest', 'quads'], freshAt: 1 })
    expect(tapSleep(sore, WRONG)).toMatchObject({ where: ['chest', 'quads'], freshAt: 1 })
    expect(tapAllGood(sore, 5)).toMatchObject({ fresh: 5, where: [], freshAt: 5 })
    expect(tapThing(tapThing(sore, 'energy', 5), 'fresh', 6)).toMatchObject({ energy: 1, fresh: 5, where: [], freshAt: 6 })
    expect(tapThing(sore, 'fresh', 5)).toMatchObject({ fresh: null, where: [], freshAt: null })
  })
  it('answers of the sheet go over the day’s, and take none away', () => {
    const day = readForm({ sleep: 1, sleepTapped: true, energy: 1, fresh: 1, calm: 5, where: ['quads'], freshAt: 7 })
    const asked = openDay(null, 444)
    // Another device's answers came in while the sheet was open.
    expect(addAnswers(day, tapSleep(asked, FINE))).toEqual({ ...day, sleep: 5, sleepHours: 7.4 })
    expect(addAnswers(day, tapAllGood(asked, 9))).toEqual({ ...day, energy: 5, fresh: 5, where: [], freshAt: 9, sleepHours: 7.4 })
    expect(addAnswers(null, asked)).toEqual(asked)
  })
  it('what another version keeps with the day stays when it is saved again', () => {
    const map = { [d]: { sleep: 3, sleepTapped: true, mood: 'fine', _ts: 1 } }
    expect(withForm(map, d, { energy: 3 }, 9)[d]).toEqual({ energy: 3, mood: 'fine', _ts: 9 })
  })
})

describe('answering', () => {
  const said = f => [f.energy, f.fresh, f.calm]
  const none = openDay(null, null)
  it('All good says that nothing is wrong, and nothing of the sleep; again takes it back', () => {
    const good = tapAllGood(none, 3)
    expect(good).toMatchObject({ energy: 5, fresh: 5, calm: 5, freshAt: 3, sleep: null })
    expect([allGood(good), isAnswered(good)]).toEqual([true, true])
    expect(tapAllGood(good)).toEqual(none)
    expect(tapAllGood(tapSleep(tapThing(none, 'energy'), WRONG), 3)).toMatchObject({ energy: 5, sleep: 1, sleepTapped: true })
  })
  it('several things can be wrong, and what is not marked is fine; the last one taken off leaves no answer', () => {
    const tired = tapThing(none, 'energy', 3)
    expect(said(tired)).toEqual([1, 5, 5])
    const both = tapThing(tired, 'calm', 4)
    expect(said(both)).toEqual([1, 5, 1])
    expect(both.freshAt).toBe(3)
    expect(allGood(both)).toBe(false)
    expect(said(tapThing(both, 'energy'))).toEqual([5, 5, 1])
    expect(tapThing(tired, 'energy')).toEqual(none)
  })
  it('an answer of before #631 can be tapped over: wrong stays wrong, and the middle one makes way', () => {
    const old = openDay(readForm({ energy: 2, fresh: 3, where: ['quads'], freshAt: 7, sleep: 5, sleepTapped: false, sleepHours: 7.4 }), null)
    expect(old).toMatchObject({ sleep: null, sleepTapped: null, sleepHours: 7.4 })
    expect(allGood(old)).toBe(false)
    expect(tapThing(old, 'calm', 9)).toMatchObject({ energy: 2, fresh: 5, calm: 1, where: [], freshAt: 9 })
    expect(tapThing(old, 'fresh', 9)).toMatchObject({ energy: 2, fresh: 1, calm: 5, where: ['quads'], freshAt: 9 })
    expect(allGood(readForm({ energy: 4, fresh: 5, calm: 4 }))).toBe(true)
    // Answered in part there, so nobody said All good.
    expect(allGood(readForm({ energy: 5 }))).toBe(false)
  })
})

describe('last night’s sleep', () => {
  const D = '2026-11-06'
  const vitals = sleepMin => ({ days: { [D]: { sleepMin } } })
  it('is measured, and no answer; what is said of it wins, and the hours stay beside it', () => {
    const open = openDay(null, 444)
    expect(open).toMatchObject({ sleep: null, sleepHours: 7.4 })
    expect(isAnswered(open)).toBe(false)
    const badly = tapSleep(open, WRONG)
    expect(badly).toMatchObject({ sleep: 1, sleepTapped: true, sleepHours: 7.4 })
    expect(isAnswered(badly)).toBe(true)
    expect(tapSleep(badly, FINE)).toMatchObject({ sleep: 5, sleepTapped: true })
    expect(tapSleep(badly, WRONG)).toEqual(open)
    // The rest of the night comes in later: another number, the same answer.
    expect(openDay(badly, 300)).toMatchObject({ sleep: 1, sleepHours: 5 })
  })
  it('hours that arrive after the answer are kept with the day, once, and the day itself is not written again', () => {
    const dayForm = withForm({}, D, tapSleep(openDay(null, null), WRONG), 1)
    const S = { dayForm }
    expect(keptHours(S, D)).toBeNull()
    expect(addSleepHours(S, null, vitals(444), D)).toBe(true)
    expect(S).toEqual({ dayForm, nightHours: { [D]: 7.4 } })
    expect(addSleepHours(S, vitals(444), vitals(444), D)).toBe(false)
    expect(addSleepHours(S, vitals(444), vitals(480), D)).toBe(true)
    expect(keptHours(S, D)).toBe(8)
    // Another phone measured this night differently and wrote that. This one's read brought nothing new.
    S.nightHours = { [D]: 7.2 }
    expect(addSleepHours(S, vitals(480), vitals(480), D)).toBe(false)
    expect(formOf(S, D)).toMatchObject({ sleep: 1, sleepTapped: true })
  })
  it('only for days with an answer that the read was about, and without a change nothing is written', () => {
    const S = { dayForm: { '2026-11-01': { energy: 5, _ts: 1 }, '2026-11-05': { _ts: 1 }, [D]: { energy: 5, sleepHours: 7.4, _ts: 1 } } }
    const all = { days: Object.fromEntries(['2026-11-01', '2026-11-04', '2026-11-05', D].map(d => [d, { sleepMin: 444 }])) }
    expect(addSleepHours(S, null, all, '2026-11-04')).toBe(false)
    expect(S.nightHours).toBeUndefined()
    expect(keptHours(S, D)).toBe(7.4)
  })
})

describe('from which day no answer counts as fine', () => {
  const S = {}
  const at = (day, on) => {
    S.dailyForm = on
    noteSwitch(S, fn => fn(S), day)
    return S.dailyFormOn
  }
  it('from the first day with it on, and not while it was off', () => {
    expect(at('2026-12-20', undefined)).toBeUndefined()
    expect(at('2026-12-27', true)).toEqual({ '2026-12-27': true })
    expect(at('2026-12-30', true)).toEqual({ '2026-12-27': true })
    at('2027-01-10', false)
    at('2027-02-01', true)
    const on = d => wasOn(S, d)
    expect(['2026-12-26', '2026-12-27', '2027-01-09', '2027-01-10', '2027-01-31', '2027-02-01', '2027-05-05'].map(on)).toEqual([false, true, true, false, false, true, true])
  })
  it('switched off and on again on one day, the days before stay', () => {
    at('2027-02-10', false)
    at('2027-02-10', true)
    expect(wasOn(S, '2027-02-09')).toBe(true)
    expect(wasOn(S, '2027-02-10')).toBe(true)
  })
  it('a profile that says nothing, or nonsense, counts nothing', () => {
    for (const dailyFormOn of [undefined, null, {}, [], { '2026-12-27': 'yes' }]) expect(wasOn({ dailyFormOn }, '2026-12-28')).toBe(false)
  })
})

describe('when the check-in shows', () => {
  const today = '2026-11-06'
  it('only when switched on: off and never asked start the workout straight away', () => {
    expect(checkinMode({}, today)).toBeNull()
    expect(checkinMode({ dailyForm: true }, today)).toBe('ask')
    expect(checkinMode({ dailyForm: false }, today)).toBeNull()
  })
  it('is offered once on the Stats card, to people who train', () => {
    const three = [{}, {}, {}]
    expect(offerCheckin({ workouts: three })).toBe(true)
    expect(offerCheckin({ workouts: three, dailyForm: false })).toBe(false)
    expect(offerCheckin({ workouts: three, dailyForm: true })).toBe(false)
    expect(offerCheckin({ workouts: [{}] })).toBe(false)
  })
  it('not twice a day', () => {
    expect(checkinMode({ dailyForm: true, dayForm: { [today]: { energy: 3, _ts: 1 } } }, today)).toBe('done')
    expect(checkinMode({ dailyForm: true, dayForm: { [today]: { sleep: 1, sleepTapped: true, _ts: 1 } } }, today)).toBe('done')
    // Sleep that an app from before #631 filled in and nobody tapped.
    expect(checkinMode({ dailyForm: true, dayForm: { [today]: { sleep: 5, sleepTapped: false, sleepHours: 8, _ts: 1 } } }, today)).toBe('ask')
  })
  it('not on a day it was put away, unless that day has an answer', () => {
    expect(checkinMode({ dailyForm: true, dailyFormDay: today }, today)).toBeNull()
    expect(checkinMode({ dailyForm: true, dailyFormDay: '2026-11-05' }, today)).toBe('ask')
    expect(checkinMode({ dailyForm: true, dailyFormDay: today, dayForm: { [today]: { energy: 3, _ts: 1 } } }, today)).toBe('done')
  })
})

describe('the deload suggestion reads the check-ins', () => {
  it('scores each answered day by how much was wrong, only inside the window', async () => {
    const { dailyFormSource } = await import('./daily-form.ts')
    const S = { dayForm: {
      '2026-10-20': { sleep: 5, energy: 5, _ts: 1 },
      '2026-10-28': { energy: 1, fresh: 5, calm: 5, sleep: 5, sleepTapped: true, _ts: 1 },
      '2026-10-29': { energy: 1, fresh: 5, calm: 5, sleep: 1, sleepTapped: true, _ts: 1 },
      '2026-10-30': { energy: 1, fresh: 5, calm: 5, sleep: 1, sleepTapped: false, _ts: 1 },
      '2026-10-31': { energy: 1, fresh: 1, calm: 1, _ts: 1 },
      '2026-11-01': { energy: 5, fresh: 5, calm: 5, _ts: 1 },
      '2026-11-05': { _ts: 1 },
    } }
    expect(dailyFormSource(S, '2026-10-22', '2026-11-04').map(x => [x.d.slice(5), x.score])).toEqual([['10-28', 0.5], ['10-29', 0], ['10-30', 0.5], ['10-31', 0], ['11-01', 1]])
  })
  it('once registered, a run of rough check-ins and falling numbers suggest a deload for both reasons', async () => {
    const { registerDailyFormSource } = await import('./daily-form.ts')
    const { deloadSuggestion, formTrend, setDailyFormSource } = await import('@forklift/core/deload-cycle')
    const sess = (d, id, w) => ({ id: d + id, d, entries: [{ id, sets: [{ w, r: 5, done: true }, { w, r: 5, done: true }] }] })
    // Old days and new ones together.
    const rough = newDayForm({ sleep: 1, energy: 2, sore: 4, stress: 4, _ts: 1 })
    const roughNow = { sleep: 1, energy: 1, fresh: 3, calm: 3, _ts: 1 }
    const S = {
      weekStart: 1,
      workouts: [sess('2026-10-12', '0025', 100), sess('2026-10-14', '0043', 120), sess('2026-10-27', '0025', 90), sess('2026-10-29', '0043', 105)],
      dayForm: Object.fromEntries(['2026-10-25', '2026-10-27', '2026-10-30', '2026-11-01', '2026-11-03'].map((d, i) => [d, i % 2 ? rough : roughNow])),
    }
    registerDailyFormSource()
    try {
      expect(formTrend(S, '2026-11-04')).toMatchObject({ low: true, n: 5 })
      expect(deloadSuggestion(S, '2026-11-04')).toMatchObject({ reason: 'both' })
    } finally { setDailyFormSource(null) }
  })
})
