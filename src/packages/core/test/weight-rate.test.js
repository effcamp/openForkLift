import { describe, expect, it } from 'vitest'
import { CHANGE_DAYS, weightRate, rateCorridor, rateStatus } from '../weight-rate.ts'
import { allCourses, changeSince } from '../scale-course.ts'
import { convertStateUnit } from '../units.ts'
import { addDays } from '../time.ts'

// #759: the weekly rate of change, and a corridor to hold it against. #592: a number only for a real change.
const TODAY = '2026-10-21'
/** Made-up mornings, about half a kilo up and down. */
const JITTER = [0.3, 0.5, -0.1, -0.4, -0.6, 0.1, 0.2, 0.6, 0, -0.3, -0.5, 0.4, 0.1, -0.2, 0.5, -0.4, -0.1, 0.3, -0.3]
/** Weighed every `step` days for `n` days up to today; `kg` says what it was so many days ago. */
const log = (kg, { n = 60, step = 1, unit = 'kg', per = 1 } = {}) => ({
  unit,
  bodyweight: Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, k) => k)
    .map(k => ({ d: addDays(TODAY, -k * step), w: Math.round((kg(k * step) + JITTER[k % JITTER.length]) * per * 10) / 10 }))
    .reverse(),
})
const steady = () => 80
const losing = ago => 80 + ago * 0.08
const gaining = ago => 80 - ago * 0.05
/** The answers a range can get, by what the weight did. */
const FEW = weightRate(log(losing, { n: 5 }), TODAY)
const SAME = weightRate(log(steady), TODAY)

describe('weekly rate', () => {
  it('is the slope of the weigh-ins, per week and in percent of body weight', () => {
    const { change, weekly } = weightRate(log(losing), TODAY)
    expect(change.beyond).toBe(true)
    expect(weekly.perWeek).toBeCloseTo(-0.56, 1)
    expect(weekly.pct).toBeCloseTo(weekly.perWeek / 81.2 * 100, 1)
    expect(weightRate(log(gaining), TODAY).weekly.perWeek).toBeCloseTo(0.35, 1)
  })

  it('of a cut begun a month ago is the cut, not what the slower trend has seen of it', () => {
    const { change, weekly } = weightRate(log(ago => 80 + Math.min(ago, 30) * 0.1), TODAY)
    expect(weekly.perWeek).toBeCloseTo(-0.7, 1)
    expect(change.delta / CHANGE_DAYS * 7).toBeGreaterThan(-0.55)
  })

  it('of a cut begun 18 days ago is hardly less: the steady days before it have little part in the line', () => {
    const { weekly } = weightRate(log(ago => 80 + Math.min(ago, 18) * 0.1), TODAY)
    expect(weekly.perWeek).toBeLessThan(-0.6)
  })

  it('has no number, and no pace, with fewer than six weigh-ins in the last three weeks', () => {
    const { change, weekly, enough } = weightRate(log(losing, { n: 120, step: 5 }), TODAY)
    expect([change.beyond, weekly, enough]).toEqual([true, null, false])
    expect(rateStatus(weightRate(log(steady, { n: 120, step: 5 }), TODAY), { dir: 'hold', by: '%', hi: 1 })).toBeNull()
  })

  it('takes six weigh-ins in the last three weeks, and none dated after today', () => {
    // Every four days, the last one today: six in these 21 days. A day later the oldest is out, and tomorrow's does not count.
    const every4 = log(losing, { n: 120, step: 4 })
    expect(weightRate(every4, TODAY).weekly.perWeek).toBeLessThan(0)
    expect(weightRate(every4, addDays(TODAY, -1)).weekly).toBeNull()
  })

  it('has no number with too few weigh-ins, or too close together', () => {
    for (const few of [FEW, weightRate(log(losing, { n: 9 }), TODAY), weightRate(log(losing, { n: 13, step: 3 }), TODAY)])
      expect(few).toMatchObject({ change: { beyond: null }, weekly: null })
    // None at all in these days.
    expect(weightRate(log(losing), addDays(TODAY, 40))).toEqual({ change: null, weekly: null, enough: false })
    expect(weightRate({}, TODAY)).toEqual({ change: null, weekly: null, enough: false })
  })

  it('has no number while the weight is about the same, also with an odd morning', () => {
    expect(SAME).toMatchObject({ change: { beyond: false }, weekly: null })
    expect(weightRate(log(ago => (ago ? 80 : 82.5)), TODAY)).toMatchObject({ change: { beyond: false }, weekly: null })
  })

  it('has none either where the trend still falls and the weigh-ins no longer do', () => {
    const turned = ago => (ago > 28 ? 80 + (ago - 28) * 0.2 : 80 + (28 - ago) * 0.02)
    const { change, weekly } = weightRate(log(turned, { n: 120 }), TODAY)
    expect(change.beyond).toBe(true)
    expect(change.delta).toBeLessThan(0)
    expect(weekly).toBeNull()
  })

  it('nor where they only just still do: a month after the end of a cut', () => {
    const ended = ago => 80 + Math.max(0, ago - 28) * 0.2 + ago * 0.005
    const { change, weekly } = weightRate(log(ended, { n: 120 }), TODAY)
    expect(change.beyond).toBe(true)
    expect(weekly).toBeNull()
  })

  it('says nothing of now once the last weigh-in is more than ten days ago', () => {
    const hold = { dir: 'hold', by: '%', hi: 1 }
    for (const [ago, status] of [[10, 'in'], [11, null]]) {
      const [still, less] = [steady, losing].map(kg => weightRate(log(kg), addDays(TODAY, ago)))
      expect([still.change.beyond, rateStatus(still, hold)]).toEqual([false, status])
      expect([less.change.beyond, less.weekly !== null, rateStatus(less, hold)]).toEqual([true, status !== null, status])
    }
  })

  it('goes by the very change the scale page names at 1M, for weigh-ins of a scale and typed ones', () => {
    for (const kg of [steady, losing, gaining, ago => 80 + ago * 0.02])
      for (const opt of [{}, { n: 8 }, { n: 25 }, { step: 3 }, { n: 120, step: 7 }]) {
        const typed = log(kg, opt)
        const scale = { ...typed, bodyweight: typed.bodyweight.map(b => ({ ...b, ins: [{ id: 's1', w: b.w, at: '07:00', body: { fat: 20 } }] })) }
        const page = changeSince(allCourses(scale).weight, 'weight', addDays(TODAY, -30))
        expect(page).not.toBeNull()
        for (const mine of [weightRate(typed, TODAY), weightRate(scale, TODAY)]) {
          expect(mine.change).toEqual(page)
          // A number only of a change, and in its direction.
          expect(!mine.weekly || (page.beyond === true && mine.weekly.perWeek * page.delta > 0)).toBe(true)
        }
      }
  })

  it('says the same in pounds', () => {
    const kg = weightRate(log(losing), TODAY).weekly, lb = weightRate(log(losing, { unit: 'lb', per: 2.20462 }), TODAY).weekly
    expect(lb.perWeek).toBeCloseTo(kg.perWeek * 2.20462, 1)
    expect(lb.pct).toBeCloseTo(kg.pct, 1)
  })
})

describe('target corridor', () => {
  const rate = (pct, perWeek = pct) => ({ change: { beyond: true }, weekly: { pct, perWeek }, enough: true })
  it('reads sizes, in any order, into a signed range', () => {
    expect(rateCorridor({ dir: 'lose', by: '%', lo: 1, hi: 0.5 })).toEqual({ dir: 'lose', by: '%', min: -1, max: -0.5 })
    expect(rateCorridor({ dir: 'gain', by: 'w', lo: 0.1, hi: 0.25 })).toEqual({ dir: 'gain', by: 'w', min: 0.1, max: 0.25 })
    expect(rateCorridor({ dir: 'hold', by: '%', lo: 0, hi: 0.2 })).toEqual({ dir: 'hold', by: '%', min: -0.2, max: 0.2 })
    expect(rateCorridor({ dir: 'gain', lo: 0, hi: 0 })).toBeNull()
    expect(rateCorridor(null)).toBeNull()
  })

  it('says in, too fast or too slow for a cut and a bulk', () => {
    const cut = { dir: 'lose', by: '%', lo: 0.5, hi: 1 }
    expect(rateStatus(rate(-0.7), cut)).toBe('in')
    expect(rateStatus(rate(-1.3), cut)).toBe('fast')
    expect(rateStatus(rate(-0.2), cut)).toBe('slow')
    expect(rateStatus(rate(0.3), cut)).toBe('slow')
    const bulk = { dir: 'gain', by: '%', lo: 0.25, hi: 0.5 }
    expect(rateStatus(rate(0.41), bulk)).toBe('in')
    expect(rateStatus(rate(0.8), bulk)).toBe('fast')
    expect(rateStatus(rate(0.1), bulk)).toBe('slow')
    expect(rateStatus(rate(-0.1), { dir: 'hold', by: '%', hi: 0.25 })).toBe('in')
    expect(rateStatus(rate(0.4), { dir: 'hold', by: '%', hi: 0.25 })).toBe('off')
  })

  it('without a change only a hold is on pace, and nothing is with too few weigh-ins', () => {
    const [lose, gain, hold] = ['lose', 'gain', 'hold'].map(dir => ({ dir, by: '%', lo: 0, hi: 0.5 }))
    expect([lose, gain, hold].map(goal => rateStatus(SAME, goal))).toEqual([null, null, 'in'])
    expect([lose, gain, hold].map(goal => rateStatus(FEW, goal))).toEqual([null, null, null])
    // Changed, and yet no number: nothing to hold against any range.
    expect(rateStatus({ change: { beyond: true }, weekly: null, enough: true }, hold)).toBeNull()
  })

  it('goes by the weight per week for a corridor in kg or lb', () => {
    const cut = { dir: 'lose', by: 'w', lo: 0.25, hi: 0.5 }
    expect(rateStatus(rate(-5, -0.3), cut)).toBe('in')
  })

  it('a corridor in the profile unit moves with a kg/lb switch, one in % does not', () => {
    const S = { unit: 'kg', bodyweight: [], rateGoal: { dir: 'lose', by: 'w', lo: 0.5, hi: 1 } }
    const lb = convertStateUnit(S, 'lb')
    expect(lb.rateGoal).toMatchObject({ dir: 'lose', by: 'w', lo: 1.1, hi: 2.2 })
    expect(convertStateUnit(lb, 'kg').rateGoal).toMatchObject({ lo: 0.5, hi: 1 })
    const pct = { unit: 'kg', bodyweight: [], rateGoal: { dir: 'lose', by: '%', lo: 0.5, hi: 1 } }
    expect(convertStateUnit(pct, 'lb').rateGoal).toEqual(pct.rateGoal)
  })
})
