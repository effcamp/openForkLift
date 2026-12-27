// Daily form insights (lib/form-insights.ts): days with something wrong against the others, only with enough data, with counts
// on both sides, a word on how sure, and lighter days left out.
import { describe, it, expect } from 'vitest'
import { newDayForm } from './profile-records.ts'
import { workoutPerformance, formInsights, insightProgress, MIN_GROUP, MIN_TOTAL } from './form-insights.ts'

const BENCH = '0025'
const day = i => { const d = new Date(2026, 8, 1 + i * 2, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const workout = (i, w) => ({
  id: 'w' + i, d: day(i), start: new Date(day(i) + 'T18:00:00').getTime(), end: new Date(day(i) + 'T19:00:00').getTime(),
  routineIds: ['push'], entries: [{ id: BENCH, sets: [{ w, r: 5, done: true }, { w, r: 5, done: true, rir: w >= 100 ? 2 : 1 }] }],
})
// Twenty sessions: on good-energy days 100 kg, on tired ones 90.
function profile(n = 20, { lighter = false } = {}) {
  const workouts = [], dayForm = {}
  for (let i = 0; i < n; i++) {
    const good = i % 2 === 0
    workouts.push(workout(i, good ? 100 : 90))
    dayForm[day(i)] = { energy: good ? 5 : 2, _ts: 1, ...(lighter && !good ? { lighter: 'load' } : {}) }
  }
  return { unit: 'kg', workouts, dayForm }
}

describe('how a workout went', () => {
  it('compares each lift with its own recent sessions, from the third one on', () => {
    const perf = workoutPerformance(profile(4))
    expect(perf.map(p => p.strength == null)).toEqual([true, true, false, false])
    expect(perf[2].strength).toBeGreaterThan(1)   // 100 against a median of 95
    expect(perf[3].strength).toBeLessThan(1)
    expect(perf[3].effort).toBe(1)
  })
})

describe('the comparisons', () => {
  const strength = (S, opts) => Object.fromEntries(formInsights(S, opts).filter(i => i.metric === 'strength').map(i => [i.factor, i]))
  const sides = i => i && [i.wrong.n, i.other.n]
  // The check-in as it is now: Tired on every other day.
  const now = (n = 20) => {
    const S = profile(n)
    S.workouts.forEach((w, i) => { S.dayForm[w.d] = { energy: i % 2 ? 1 : 5, fresh: 5, calm: 5, _ts: 1 } })
    return S
  }

  it('finds that tired days lift less, says how many on each side and how sure', () => {
    const ins = formInsights(profile())
    const x = ins.find(i => i.factor === 'energy' && i.metric === 'strength')
    expect(x.diff).toBeLessThan(-5)
    expect(sides(x)).toEqual([9, 9])
    expect(x.confidence).toBe('consistent')
    expect(x.flat).toBe(false)
    expect(ins[0].flat).toBe(false)
  })
  it('reads old answers and new ones together, and the middle ones count on neither side', () => {
    const S = now()
    S.workouts.forEach((w, i) => {
      const good = i % 2 === 0
      if (i < 6) S.dayForm[w.d] = newDayForm({ sleep: good ? 4 : 2, energy: good ? 5 : 1, sore: good ? 2 : 4, stress: good ? 1 : 5, _ts: 1 })
      else if (i < 8) S.dayForm[w.d] = { energy: 3, fresh: 3, calm: 3, _ts: 1 }
    })
    expect(sides(strength(S).energy)).toEqual([8, 8])
    expect(strength(S).any).toBeUndefined()
  })
  it('days without an answer count as fine from when the check-in was on, and are unknown before', () => {
    const S = now()
    S.dayForm = Object.fromEntries(Object.entries(S.dayForm).filter(([, f]) => f.energy === 1))
    expect(strength(S)).toEqual({})
    S.dailyFormOn = { [day(0)]: true }
    expect(sides(strength(S).energy)).toEqual([9, 9])
    S.dailyFormOn = { [day(0)]: true, [day(4)]: false, [day(8)]: true }
    expect(sides(strength(S).energy)).toEqual([9, 7])
    // Nothing is saved for them.
    expect(Object.keys(S.dayForm)).toHaveLength(10)
  })
  it('a night is what was said of it, else the hours, and a day says nothing about it', () => {
    const S = now()
    const vitals = { days: Object.fromEntries(S.workouts.map((w, i) => [w.d, { sleepMin: i % 2 ? 330 : 480 }])) }
    expect(sides(strength(S, { vitals }).sleep)).toEqual([9, 9])
    expect(strength({ ...S, dayForm: {}, dailyFormOn: { [day(0)]: true } }).sleep).toBeUndefined()
    // Slept well after a short night, and badly after a long one. An old answer that was only filled in says nothing.
    S.dayForm[day(3)] = { ...S.dayForm[day(3)], sleep: 5, sleepTapped: true }
    S.dayForm[day(5)] = { ...S.dayForm[day(5)], sleep: 5, sleepTapped: true }
    S.dayForm[day(4)] = { ...S.dayForm[day(4)], sleep: 1, sleepTapped: true }
    S.dayForm[day(6)] = { ...S.dayForm[day(6)], sleep: 1, sleepTapped: false }
    expect(sides(strength(S, { vitals }).sleep)).toEqual([8, 10])
    // On a device without the watch: the hours kept with the days, the ones that came in later first.
    S.workouts.forEach((w, i) => { S.dayForm[w.d] = { energy: 5, fresh: 5, calm: 5, sleepHours: i % 2 ? 6.9 : 7, _ts: 1 } })
    expect(sides(strength(S).sleep)).toEqual([9, 9])
    S.nightHours = { [day(3)]: 7.5 }
    expect(sides(strength(S).sleep)).toEqual([8, 10])
  })
  it('puts all that was wrong together when that is more than one thing, a night slept badly too', () => {
    const S = now()
    expect(strength(S).any).toBeUndefined()
    S.workouts.forEach((w, i) => { S.dayForm[w.d] = { energy: i % 4 === 1 ? 1 : 5, fresh: 5, calm: 5, ...(i % 4 === 3 ? { sleep: 1, sleepTapped: true } : {}), _ts: 1 } })
    expect(Object.keys(strength(S))).toEqual(['any'])
    expect(sides(strength(S).any)).toEqual([9, 9])
  })
  it('shows what was wrong together when none of the things has enough to be shown', () => {
    const S = { ...profile(16), dayForm: {} }
    // From the third workout on: five Tired, four not, and five from before where only the muscles were answered.
    S.workouts.slice(2).forEach((w, i) => { S.dayForm[w.d] = i < 5 ? { energy: 1, _ts: 1 } : i < 9 ? { energy: 5, _ts: 1 } : { fresh: 5, _ts: 1 } })
    expect(sides(strength(S).any)).toEqual([5, 9])
  })
  it('stays quiet until there is enough on both sides, and says how far it is', () => {
    expect(formInsights(profile(MIN_GROUP + 2))).toEqual([])
    expect(insightProgress(profile(8))).toEqual({ wrong: 3, other: 3 })
    const S = { ...profile(MIN_TOTAL + 10), dayForm: {}, dailyFormOn: { [day(0)]: true } }
    S.dayForm[day(7)] = { energy: 5, fresh: 1, calm: 5, _ts: 1 }
    expect(formInsights(S)).toEqual([])
    expect(insightProgress(S)).toEqual({ wrong: 1, other: 21 })
    expect(insightProgress({ unit: 'kg', workouts: [], dayForm: {} })).toEqual({ wrong: 0, other: 0 })
  })
  it('leaves the days made lighter on purpose out of it', () => {
    expect(formInsights(profile(20, { lighter: true })).filter(i => i.factor === 'energy')).toEqual([])
  })
  it('calls a gap within the noise what it is', () => {
    const S = profile()
    // The same lifts whatever the energy: every comparison is flat.
    S.workouts.forEach(w => { w.entries[0].sets.forEach(s => { s.w = 95; if (s.rir != null) s.rir = 1 }) })
    const ins = formInsights(S)
    expect(ins.length).toBeGreaterThan(0)
    expect(ins.filter(i => !i.flat).map(i => [i.factor, i.metric, i.diff])).toEqual([])
  })
})
