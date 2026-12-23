// The daily-form check-in (lib/daily-form.ts): what it stores, when it asks, and going lighter.
import { describe, it, expect } from 'vitest'
import { offerCheckin, readForm, formOf, formDays, formScore, isRough, checkinMode, withForm, sleepRatingOf, suggestSleep, tapAnswer, tapSpot, addAnswers, lighterChanges, goLighter, canGoLighter, LIGHTER_PCT } from './daily-form.ts'
import { newDayForm } from './profile-records.ts'
import { isWarmupRow } from '@forklift/core/workout-model'

const BENCH = '0025', CURL = '0294', PLANK = '0464'
const row = (w, r, done = false) => ({ w, r, done })
const session = () => ({
  unit: 'kg', exWeights: {}, workouts: [], week: {}, dayPlan: {}, routines: [],
  active: {
    id: 'a1', d: '2026-11-06', cur: 0, entries: [
      { id: BENCH, target: { sets: 3, reps: 5, weight: 80 }, sets: [{ w: 40, r: 5, done: true, phase: 'warmup', warmup: true }, row(80, 5, true), row(80, 5), row(80, 5)] },
      { id: CURL, target: { sets: 3, reps: 10, weight: 14 }, sets: [row(14, 10), row(14, 10), row(14, 10)] },
      { id: PLANK, target: { sets: 1, sec: 60 }, sets: [{ sec: 60, w: 0, done: false }] },
    ],
  },
})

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
    expect(stored({ sleep: 5, sleepHours: 7.4, sleepTapped: false })).toEqual({ sleep: 5, sleepHours: 7.4, sleepTapped: false, _ts: 1 })
    expect(stored({ sleep: 1, sleepHours: 7.4, sleepTapped: true })).toEqual({ sleep: 1, sleepHours: 7.4, sleepTapped: true, _ts: 1 })
    // Taken back: the hours stay, and there is no answer to say anything of.
    expect(stored({ sleep: null, energy: 3, sleepHours: 7.4, sleepTapped: true })).toEqual({ energy: 3, sleepHours: 7.4, _ts: 1 })
    expect(stored({ sleep: 3, sleepHours: null, sleepTapped: true })).toEqual({ sleep: 3, sleepTapped: true, _ts: 1 })
    expect(stored({ sleepHours: 7.4 })).toEqual({ _ts: 1 })
    expect(formOf({ dayForm: { [d]: { sleep: 4, _ts: 1 } } }, d)).toMatchObject({ sleep: 4, sleepHours: null, sleepTapped: null })
  })
  it('lists the answered days oldest first', () => {
    const S = { dayForm: { '2026-11-02': { energy: 4, _ts: 1 }, '2026-11-01': { sleep: 5, _ts: 1 }, '2026-11-03': { _ts: 1 } } }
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
  it('goes with Fresh, or with the answer taken back, and stays between Sore and Meh', () => {
    const sore = tapSpot(tapSpot(tapAnswer(suggestSleep(null, null).form, 'fresh', 1, 1), 'quads'), 'chest')
    expect(sore).toMatchObject({ fresh: 1, where: ['chest', 'quads'], freshAt: 1 })
    expect(tapSpot(sore, 'quads')).toMatchObject({ where: ['chest'], freshAt: 1 })
    expect(tapAnswer(sore, 'fresh', 3, 5)).toMatchObject({ fresh: 3, where: ['chest', 'quads'], freshAt: 5 })
    expect(tapAnswer(sore, 'fresh', 5, 5)).toMatchObject({ fresh: 5, where: [], freshAt: 5 })
    expect(tapAnswer(sore, 'fresh', 1, 5)).toMatchObject({ fresh: null, where: [], freshAt: null })
    expect(tapAnswer(sore, 'calm', 1, 5)).toMatchObject({ where: ['chest', 'quads'], freshAt: 1 })
  })
  it('answers of the sheet go over the day’s, and take none away', () => {
    const day = readForm({ sleep: 1, sleepTapped: true, energy: 3, fresh: 1, where: ['quads'], freshAt: 7 })
    const asked = suggestSleep(null, 7.4).form
    // Another device's answers came in while the sheet was open, and only the suggestion is on it.
    expect(addAnswers(day, asked)).toEqual(day)
    expect(addAnswers(day, tapAnswer(asked, 'calm', 5))).toEqual({ ...day, calm: 5 })
    expect(addAnswers(day, tapAnswer(asked, 'sleep', 5))).toMatchObject({ sleep: 5, sleepHours: 7.4, sleepTapped: true, energy: 3 })
    expect(addAnswers(day, tapAnswer(asked, 'fresh', 3, 9))).toMatchObject({ sleep: 1, fresh: 3, where: [], freshAt: 9 })
    expect(addAnswers(null, asked)).toEqual(asked)
  })
  it('what another version keeps with the day stays when it is saved again', () => {
    const map = { [d]: { sleep: 3, sleepTapped: true, mood: 'fine', _ts: 1 } }
    expect(withForm(map, d, { energy: 3 }, 9)[d]).toEqual({ energy: 3, mood: 'fine', _ts: 9 })
  })
})

describe('last night’s sleep, filled in', () => {
  const day = f => readForm(withForm({}, 'x', f, 1).x)
  it('is a suggestion until it is tapped, and is saved as one beside another answer', () => {
    const { form, suggested } = suggestSleep(null, 7.4)
    expect(form).toMatchObject({ sleep: 5, sleepHours: 7.4, sleepTapped: false })
    expect(suggested).toBe(true)
    const kept = day(tapAnswer(form, 'energy', 3))
    expect(kept).toMatchObject({ sleep: 5, energy: 3, sleepTapped: false })
    // The night turns out shorter when the watch has sent all of it: still the phone's answer.
    expect(suggestSleep(kept, 6.5)).toMatchObject({ form: { sleep: 3, sleepHours: 6.5 }, suggested: true })
    expect(suggestSleep(kept, null)).toMatchObject({ form: { sleep: 5, sleepHours: 7.4 }, suggested: true })
  })
  it('stays yours once tapped, also on the next look', () => {
    const mine = day(tapAnswer(suggestSleep(null, 7.4).form, 'sleep', 5))
    expect(mine).toMatchObject({ sleep: 5, sleepTapped: true })
    expect(suggestSleep(mine, 5)).toMatchObject({ form: { sleep: 5 }, suggested: false })
    expect(suggestSleep(readForm({ sleep: 4 }), 5)).toMatchObject({ form: { sleep: 4 }, suggested: false })
  })
  it('taken back beside another answer, it is not filled in again', () => {
    let f = tapAnswer(suggestSleep(null, 7.4).form, 'energy', 3)
    f = tapAnswer(tapAnswer(f, 'sleep', 5), 'sleep', 5)
    expect(f.sleep).toBeNull()
    expect(suggestSleep(day(f), 7.4)).toMatchObject({ form: { sleep: null, energy: 3 }, suggested: false })
  })
  it('comes in when the hours arrive after the first answer', () => {
    expect(suggestSleep(day({ energy: 3 }), 6.2)).toMatchObject({ form: { sleep: 3, energy: 3 }, suggested: true })
  })
})

describe('how good a day looks', () => {
  it('averages what was answered, high being good for every one', () => {
    expect(formScore({ sleep: 5, energy: 5, fresh: 5, calm: 5 })).toBe(5)
    expect(formScore({ sleep: 1, energy: null, fresh: 1, calm: null })).toBe(1)
    expect(formScore({ sleep: 3, energy: 4, fresh: null, calm: null })).toBe(3.5)
    expect(formScore({})).toBeNull()
  })
  it('scores a day from before #487 as it always did, once it is turned round', () => {
    // As the version before scored it: soreness and stress turned round on every read.
    const before = f => { const v = [f.sleep, f.energy, f.sore && 6 - f.sore, f.stress && 6 - f.stress].filter(Boolean); return Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100 }
    for (const old of [{ sleep: 2, energy: 3, sore: 4, stress: 1 }, { sore: 2 }, { energy: 5, stress: 5 }, { sleep: 4, energy: 4, sore: 2, stress: 2 }])
      expect(formScore(readForm(newDayForm(old)))).toBe(before(old))
  })
  it('calls a day rough with two bad answers at least, and more bad than good', () => {
    const day = (sleep, energy = null, fresh = null, calm = null) => isRough({ sleep, energy, fresh, calm })
    expect(day(1, 1, 1, 1)).toBe(true)
    expect(day(5, 5, 5, 5)).toBe(false)
    expect(day(1, 3, 3, 3)).toBe(false)
    expect(day(1)).toBe(false)
    expect(day(1, 1)).toBe(true)
    expect(day(1, 1, 5, 3)).toBe(true)
    expect(day(1, 1, 5, 5)).toBe(false)
    expect(isRough({})).toBe(false)
    expect(isRough(null)).toBe(false)
  })
  it('turns hours of sleep into one of the three answers', () => {
    expect([4, 5.9, 6, 6.9, 7, 9].map(sleepRatingOf)).toEqual([1, 1, 3, 3, 5, 5])
    expect(sleepRatingOf(null)).toBeNull()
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
  })
  it('not on a day it was put away, unless that day has an answer', () => {
    expect(checkinMode({ dailyForm: true, dailyFormDay: today }, today)).toBeNull()
    expect(checkinMode({ dailyForm: true, dailyFormDay: '2026-11-05' }, today)).toBe('ask')
    expect(checkinMode({ dailyForm: true, dailyFormDay: today, dayForm: { [today]: { energy: 3, _ts: 1 } } }, today)).toBe('done')
  })
})

describe('going lighter', () => {
  it('takes 10% off the open work sets only, rounded down to the plates', () => {
    const S = session()
    expect(goLighter(S, 'load')).toBe(2)
    const bench = S.active.entries[0].sets
    expect(bench[0].w).toBe(40)                 // the logged warm-up stays
    expect(bench.filter(r => !isWarmupRow(r)).map(r => r.w)).toEqual([80, 70, 70])   // 72 rounds down to the 2.5 kg plates
    expect(S.active.entries[1].sets.every(r => r.w <= 14 * (1 - LIGHTER_PCT / 100) + 0.01)).toBe(true)
    expect(S.active.entries[2].sets[0].sec).toBe(60)   // no weight, nothing to take off
  })
  it('or one open work set fewer where there are two or more', () => {
    const S = session()
    goLighter(S, 'sets')
    expect(S.active.entries[0].sets.filter(r => !isWarmupRow(r))).toHaveLength(2)
    expect(S.active.entries[1].sets).toHaveLength(2)
    expect(S.active.entries[2].sets).toHaveLength(1)
  })
  it('keeps the lighter session out of progression, said on the session', () => {
    const S = session()
    goLighter(S, 'load')
    expect(S.active.noProg).toBe(true)
    expect(S.active.entries.every(e => e.noProg === true)).toBe(true)
    expect(S.active.lighter).toBe('load')
  })
  it('changes nothing for a session it cannot make lighter', () => {
    const S = { ...session(), active: { id: 'x', cur: 0, entries: [{ id: PLANK, sets: [{ sec: 60, w: 0, done: false }] }] } }
    expect(canGoLighter(S.active, 'load')).toBe(false)
    expect(canGoLighter(S.active, 'sets')).toBe(false)
    expect(goLighter(S, 'load')).toBe(0)
    expect(S.active.noProg).toBeUndefined()
    expect(lighterChanges(null, 'load')).toEqual([])
  })
})

describe('the deload suggestion reads the check-ins', () => {
  it('turns each answered day into a 0 to 1 score, only inside the window', async () => {
    const { dailyFormSource } = await import('./daily-form.ts')
    const S = { dayForm: { '2026-10-20': { sleep: 5, energy: 5, _ts: 1 }, '2026-10-28': { sleep: 1, energy: 2, fresh: 1, _ts: 1 }, '2026-11-05': { _ts: 1 } } }
    expect(dailyFormSource(S, '2026-10-22', '2026-11-04')).toEqual([{ d: '2026-10-28', score: 0.08 }])
    expect(dailyFormSource(S, '2026-10-01', '2026-11-04')[0]).toEqual({ d: '2026-10-20', score: 1 })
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
