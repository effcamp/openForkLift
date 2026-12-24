import { describe, expect, it } from 'vitest'
import { allCourses, changeSince, scaleCourses, scatterOf, type CoursePoint } from '../scale-course.ts'
import type { WeighInLog } from '../scale-log.ts'
import { addDays } from '../time.ts'
import { heaviest, trendAlong } from '../weight-trend.ts'

const START = '2026-01-01'
/** Made-up mornings: the same ups and downs of about half a kilo for everyone, so the tests are the same each time. */
const JITTER = [0.3, 0.5, -0.1, -0.4, -0.6, 0.1, 0.2, 0.6, 0, -0.3, -0.5, 0.4, 0.1, -0.2, 0.5, -0.4, -0.1, 0.3, -0.3]
const morning = (i: number) => JITTER[i % JITTER.length] ?? 0

/** The course of a weight on some days, `kg` saying what it was before the ups and downs. */
function course(days: readonly number[], kg: (day: number) => number = () => 80): CoursePoint[] {
  const readings = days.map(i => ({ d: addDays(START, i), v: Math.round((kg(i) + morning(i)) * 10) / 10 }))
  const trend = trendAlong(readings)
  return readings.map((r, i) => ({ ...r, trend: trend[i] ?? r.v, ours: true }))
}
const every = (n: number, to: number) => Array.from({ length: Math.ceil(to / n) }, (_, i) => i * n)
const beyond = (points: CoursePoint[], from = 0) => changeSince(points, 'weight', addDays(START, from))?.beyond

describe('the scatter', () => {
  it('is what the mornings differ by, not what was lost, and one odd morning is no part of it', () => {
    const steady = scatterOf(course(every(1, 60)))
    expect(steady).toBeGreaterThan(0.3)
    expect(steady).toBeLessThan(0.7)
    expect(Math.abs(scatterOf(course(every(1, 60), i => 80 - i / 30)) - steady)).toBeLessThan(0.1)
    expect(Math.abs(scatterOf(course(every(1, 60), i => (i === 30 ? 83 : 80))) - steady)).toBeLessThan(0.1)
    expect(scatterOf(every(7, 70).map(i => ({ d: addDays(START, i), v: 80 - i * 0.05 })))).toBeCloseTo(0, 5)
    expect(scatterOf([])).toBe(0)
  })
})

describe('whether it is a change', () => {
  it('two weeks of steady weigh-ins: about the same', () => {
    expect(beyond(course(every(1, 14)))).toBe(false)
  })
  it('too few of them, or too close together: not enough to tell', () => {
    expect(beyond(course(every(3, 15), i => 80 - i / 5))).toBeNull()
    expect(beyond(course(every(1, 9), i => 80 - i / 5))).toBeNull()
    expect(changeSince(course([0]), 'weight', null)).toBeNull()
    expect(changeSince([], 'weight', null)).toBeNull()
    expect(changeSince(undefined, 'fat', null)).toBeNull()
  })
  it.each([0, 6, 13])('one odd morning in two weeks (day %i) is none', odd => {
    expect(beyond(course(every(1, 14), i => (i === odd ? 83 : 80)))).not.toBe(true)
  })
  it.each([
    [[0, 3, 10, 17, 24, 31, 38, 45], 3],
    [every(3, 60), 3],
    [every(3, 60), 6],
    [[0, 4, 7, 11, 14, 18, 21, 25, 28, 32], 4]
  ])('nor is one in a first week with few of them (days %j, day %i odd)', (days, odd) => {
    for (const kg of [77, 83])
      for (const from of [0, 6])
        expect(
          beyond(
            course(days, i => (i === odd ? kg : 80)),
            from
          )
        ).not.toBe(true)
  })
  it('one odd morning at the start of months is none either', () => {
    expect(beyond(course(every(1, 90), i => (i === 0 ? 83 : 80)))).toBe(false)
  })
  it.each([1, 2, 3])('2 kg in two months, weighed every %i days: a change', n => {
    const c = changeSince(
      course(every(n, 61), i => 80 - i / 30),
      'weight',
      START
    )
    expect(c?.beyond).toBe(true)
    expect(c?.delta).toBeLessThan(-1.2)
    expect(c?.delta).toBeGreaterThan(-2.3)
  })
  it('after a month without the scale, the first weigh-in can not say, and some more can', () => {
    const before = every(1, 60)
    const lighter = (i: number) => (i < 60 ? 80 : 77)
    expect(beyond(course([...before, 90], lighter), 30)).toBeNull()
    expect(beyond(course([...before, ...every(1, 14).map(i => i + 90)], lighter), 30)).toBe(true)
    expect(beyond(course([...before, ...every(1, 14).map(i => i + 90)]), 30)).toBe(false)
  })
  it('ten kilos over half a year without the scale are ten kilos', () => {
    const days = [...every(1, 60), ...every(1, 7).map(i => i + 240)]
    const c = changeSince(
      course(days, i => (i < 60 ? 90 : 80)),
      'weight',
      START
    )
    expect(c?.beyond).toBe(true)
    expect(Math.abs((c?.delta ?? 0) + 10)).toBeLessThan(1)
  })
  it('a lone weigh-in long ago is nothing to compare with', () => {
    expect(beyond(course([0, ...every(1, 30).map(i => i + 200)], i => (i ? 76 : 80)))).toBeNull()
  })
  it('the BMI says what the weight says', () => {
    for (const n of [14, 30, 45, 61]) {
      const weight = course(every(1, n), i => 80 - i / 40)
      const bmi = weight.map(p => ({ ...p, v: p.v / 1.78 ** 2, trend: p.trend / 1.78 ** 2 }))
      expect(changeSince(bmi, 'bmi', START)?.beyond).toBe(beyond(weight))
    }
  })
  it('never less than the least worth a word, however steady the scale is', () => {
    const still = every(1, 30).map(i => ({ d: addDays(START, i), v: 20 - i * 0.01, trend: 20 - i * 0.01, ours: true }))
    const c = changeSince(still, 'fat', START)
    expect(c).toMatchObject({ limit: 0.5, beyond: false })
    expect(c?.delta).toBeCloseTo(-0.29, 5)
  })
})

// Many made-up people, whose weight is known: water that is up one morning is half up the next one too.
describe('how often it is wrong', () => {
  let seed = 7
  const random = () => {
    seed = (seed * 48_271) % 2_147_483_647
    return seed / 2_147_483_647
  }
  const people = (days: readonly number[], kg: (i: number) => number, from = 0): number => {
    const n = 300
    let changed = 0
    for (let p = 0; p < n; p++) {
      let water = 0
      const drift = Array.from({ length: (days.at(-1) ?? 0) + 1 }, () => {
        const normal = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
        return (water = water / 2 + Math.sqrt(0.75) * 0.5 * normal)
      })
      const readings = days.map(i => ({ d: addDays(START, i), v: Math.round((kg(i) + (drift[i] ?? 0)) * 10) / 10 }))
      const trend = trendAlong(readings)
      const points = readings.map((r, i) => ({ ...r, trend: trend[i] ?? r.v, ours: true }))
      if (changeSince(points, 'weight', addDays(START, from))?.beyond) changed++
    }
    return changed / n
  }
  const twice = every(7, 60).flatMap(i => [i, i + 3])
  it('calls a steady weight changed less than one time in ten', () => {
    expect(people(every(1, 14), () => 80)).toBeLessThan(0.1)
    expect(people(every(1, 100), () => 80, 70)).toBeLessThan(0.1)
    expect(people(every(3, 100), () => 80, 10)).toBeLessThan(0.1)
    expect(people(every(7, 100), () => 80, 10)).toBeLessThan(0.1)
    // Twice a week, and the second one odd.
    expect(people(twice, i => (i === 3 ? 83 : 80))).toBeLessThan(0.1)
  })
  it('sees 2 kg in two months nearly always, and in most who step on it once a week', () => {
    expect(people(every(1, 61), i => 80 - i / 30)).toBeGreaterThan(0.9)
    expect(people(every(7, 64), i => 80 - i / 30)).toBeGreaterThan(0.6)
  })
})

it('the heaviest reading of a trend is the first of a few, the first after a gap, and else the last', () => {
  const on = (...days: number[]) => days.map(i => ({ d: addDays(START, i) }))
  expect(heaviest(on(0, 1, 2, 3))).toBe(0)
  expect(heaviest(on(...every(1, 60), 90, 91, 92))).toBe(60)
  expect(heaviest(on(...every(1, 60)))).toBe(59)
  expect(heaviest([])).toBe(0)
})

describe('the courses of a log', () => {
  const reading = (i: number, at: string, w: number, body?: Record<string, number>) => ({
    id: `s${i}${at}`,
    d: addDays(START, i),
    at,
    w,
    t: 1_767_250_000_000 + i * 86_400_000 + Number(at.slice(0, 2)) * 3_600_000,
    ...(body ? { src: 'scale', body } : {})
  })
  const day = (i: number, ...ins: ReturnType<typeof reading>[]) => ({ d: addDays(START, i), w: ins[0]?.w ?? 0, ins })
  const hub = (i: number, k: 'fat' | 'lean', v: number) => ({
    k,
    v,
    d: addDays(START, i),
    t: 1_767_250_000_000 + i * 86_400_000
  })

  it('is empty without a scale, with or without weights', () => {
    expect(allCourses({}, 175)).toEqual({})
    expect(allCourses({ bodyweight: [day(0, reading(0, '07:00', 80))] }, 175)).toEqual({})
  })
  it('works out lean mass, fat and BMI, in kg for a profile in pounds', () => {
    const log: WeighInLog = { unit: 'lb', bodyweight: [day(0, reading(0, '07:00', 176.4, { fat: 25 }))] }
    const c = allCourses(log, 200)
    expect(c.weight?.[0]?.v).toBeCloseTo(80, 1)
    expect(c.lean?.[0]?.v).toBeCloseTo(60, 1)
    expect(c.fatKg?.[0]?.v).toBeCloseTo(20, 1)
    expect(c.bmi?.[0]?.v).toBeCloseTo(20, 1)
    expect(allCourses(log).bmi).toBeUndefined()
    expect(scaleCourses(log).lean).toBeUndefined()
  })
  it("keeps the scale's own lean mass", () => {
    const c = allCourses({ bodyweight: [day(0, reading(0, '07:00', 80, { fat: 25, lean: 59.5 }))] })
    expect(c.lean?.[0]?.v).toBe(59.5)
    // The fat goes by the body fat, whatever the day's weight was corrected to since.
    const fat = (59.5 * 25) / 75
    expect(c.fatKg?.[0]?.v).toBeCloseTo(fat, 5)
    expect(
      allCourses({ bodyweight: [day(0, reading(0, '07:00', 76, { fat: 25, lean: 59.5 }))] }).fatKg?.[0]?.v
    ).toBeCloseTo(fat, 5)
    const hubLean = { b: hub(0, 'lean', 60) }
    expect(allCourses({ bodyComp: hubLean, bodyweight: [day(0, reading(0, '07:00', 80))] }).fatKg?.[0]?.v).toBeCloseTo(
      20,
      5
    )
  })
  it('leaves out what is broken', () => {
    const broken = {
      a: { ...hub(0, 'fat', 20), d: 'someday' },
      b: { ...hub(1, 'fat', 20), v: '20.5' as unknown as number },
      c: hub(2, 'fat', 200)
    }
    expect(scaleCourses({ bodyComp: broken }).fat).toEqual([
      { d: addDays(START, 1), v: 20.5, trend: 20.5, ours: false }
    ])
    expect(allCourses({ bodyComp: broken, bodyweight: [{ d: 'someday', w: 80 }] }).weight).toBeUndefined()
  })
  it("takes the day's value by the daily setting", () => {
    const bodyweight = [day(0, reading(0, '07:00', 80, { fat: 20 }), reading(0, '20:00', 81, { fat: 23 }))]
    const fat = (bwDaily?: string) => scaleCourses({ bodyweight, bwDaily }).fat?.[0]?.v
    expect([fat(), fat('first'), fat('avg'), fat('last')]).toEqual([20, 20, 21.5, 23])
  })
  it('keeps the trend of two sources apart, and compares within the latest one', () => {
    const days = every(1, 40)
    const log: WeighInLog = {
      bodyComp: Object.fromEntries(days.slice(0, 20).map(i => ['b' + i, hub(i, 'fat', 30)])),
      bodyweight: days.slice(20).map(i => day(i, reading(i, '07:00', 80, { fat: 20 })))
    }
    const fat = scaleCourses(log).fat ?? []
    expect(fat.map(p => p.trend)).toEqual(days.map(i => (i < 20 ? 30 : 20)))
    const c = changeSince(fat, 'fat', START)
    expect(c).toMatchObject({ from: { d: addDays(START, 20) }, delta: 0, beyond: false })
  })
})
