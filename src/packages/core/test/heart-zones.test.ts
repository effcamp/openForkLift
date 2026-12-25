import { describe, expect, it } from 'vitest'
import {
  countZones,
  heartLine,
  heartPeriods,
  isLimits,
  limitsBetween,
  lineStep,
  loggedSpans,
  noMinutes,
  restingLine,
  stepsOf,
  workoutTimes,
  zoneAt,
  zonesFor,
  type HeartDay,
  type ZoneLimits
} from '../heart-zones.ts'

const LIMITS: ZoneLimits = [110, 130, 160]
const at = (h: number, m = 0) => Date.UTC(2026, 5, 3, h, m)
const minute = (h: number, m = 0) => at(h, m) / 60_000

describe('the limits', () => {
  it('lie at 40, 60 and 85 % between the resting and the highest heart rate', () => {
    expect(limitsBetween(60, 180)).toEqual([108, 132, 162])
    // Two that make no sense together give none.
    expect(limitsBetween(150, 180)).toBeNull()
  })
  it('come from the age, a typed highest goes before it, and typed limits before both', () => {
    const about = { birthYear: 1986, year: 2026, resting: 60 }
    expect(zonesFor(null, about)).toMatchObject({
      limits: [108, 132, 162],
      typed: false,
      highest: 180,
      highestTyped: false
    })
    expect(zonesFor({ highest: 200 }, about)).toMatchObject({ limits: [116, 144, 179], highestTyped: true })
    expect(zonesFor({ highest: 200, limits: LIMITS }, about)).toMatchObject({ limits: LIMITS, typed: true })
  })
  it('are not guessed', () => {
    expect(zonesFor(null, { year: 2026, resting: 60 })).toMatchObject({ limits: null, highest: null })
    expect(zonesFor(undefined, { birthYear: 1986, year: 2026, resting: null })).toMatchObject({
      limits: null,
      resting: null
    })
    expect(zonesFor({ limits: LIMITS }, { year: 2026, resting: null }).limits).toEqual(LIMITS)
    // What is no setting counts as none.
    expect(zonesFor({ limits: [130, 110, 160], highest: 'x' }, { year: 2026, resting: 60 }).limits).toBeNull()
  })
  it('rise, in whole beats', () => {
    expect(isLimits(LIMITS)).toBe(true)
    for (const no of [[110, 110, 160], [110, 130], [110.5, 130, 160], [10, 130, 160], [110, 130, 260], 'x', null])
      expect(isLimits(no), JSON.stringify(no)).toBe(false)
  })
  it('take a minute as it is written, and have no name for what lies under them', () => {
    expect([109.4, 109.5, 129.6, 160, 60].map(v => zoneAt(v, LIMITS))).toEqual([-1, 0, 1, 2, -1])
  })
})

describe('what was logged', () => {
  const set = { w: 60, r: 8, done: true }
  const lift = { id: 'x1', sets: [set], target: { mode: 'reps' } }
  const ride = { id: 'x2', sets: [{ min: 30, done: true }], target: { mode: 'cardio' } }
  const w = (over: object) => ({ id: 'w', d: '2026-06-03', start: at(17), end: at(18), entries: [lift], ...over })
  const parts = (list: object[]) => loggedSpans({ workouts: list }).map(s => s.part)
  it('is lifting unless all of it was cardio', () => {
    expect(parts([w({}), w({ entries: [ride, lift] }), w({ entries: [ride] })])).toEqual([
      'lifting',
      'lifting',
      'activity'
    ])
    // Planned lifts that nobody did make no lifting of a ride.
    expect(parts([w({ entries: [ride, { ...lift, sets: [{ w: 60, r: 8 }] }] })])).toEqual(['activity'])
  })
  it('begins before its pauses, and needs a time', () => {
    expect(loggedSpans({ workouts: [w({ pausedMs: 600_000 })] })[0]).toMatchObject({ start: at(16, 50), end: at(18) })
    expect(parts([w({ start: undefined }), w({ end: at(16) }), w({ end: null })])).toEqual([])
  })
  it('takes activities with a time, not refused or removed ones', () => {
    const activities = {
      a: { d: '2026-06-03', sport: 'walk', min: 30, at: at(9) },
      b: { d: '2026-06-03', sport: 'run', min: 30 },
      c: { at: at(10), end: at(11), no: true },
      d: { _ts: 1 }
    }
    expect(loggedSpans({ activities })).toEqual([{ part: 'activity', start: at(9), end: at(9, 30), name: 'walk' }])
  })
})

describe('the minutes', () => {
  it('count once each: as lifting before anything else', () => {
    const spans = [
      { part: 'activity', start: at(9), end: at(10) },
      // The watch's own session, longer than the workout logged here.
      { part: 'activity', start: at(16, 50), end: at(18, 10) },
      { part: 'lifting', start: at(17), end: at(18) }
    ] as const
    const minutes = [minute(8), minute(9), minute(9, 59), minute(10), minute(17), minute(17, 30), minute(18, 5)]
    expect(countZones(minutes, [115, 115, 135, 115, 135, 165, 115], [...spans], LIMITS)).toEqual({
      lifting: [0, 1, 1],
      activity: [2, 1, 0],
      rest: [2, 0, 0]
    })
  })
  it('belong to what their middle lies in', () => {
    const spans = [{ part: 'lifting' as const, start: at(17, 0) + 40_000, end: at(17, 2) + 40_000 }]
    const minutes = [minute(17, 0), minute(17, 1), minute(17, 2)]
    expect(countZones(minutes, [115, 115, 115], spans, LIMITS)).toMatchObject({ lifting: [2, 0, 0], rest: [1, 0, 0] })
  })
})

describe('the line of a workout', () => {
  it('has a point every ten seconds, and fewer the longer it was', () => {
    const minutes = [1, 100, 101, 600, 1440]
    expect(minutes.map(m => lineStep(m * 60_000) / 1000)).toEqual([10, 10, 20, 60, 300])
  })
  it('averages what was read in each step, and leaves a step without a reading out', () => {
    const start = at(17)
    const s = (sec: number, bpm: number): [number, number] => [start + sec * 1000, bpm]
    const steps = stepsOf([s(0, 100), s(4, 101), s(9, 104), s(30, 150)], 10_000)
    // Four readings, not the two steps, make the average.
    expect(heartLine(10_000, steps)).toEqual({
      step: 10_000,
      at: [start, start + 30_000],
      bpm: [102, 150],
      average: 114,
      highest: 150
    })
    expect(heartLine(10_000, [])).toEqual({ step: 10_000, at: [], bpm: [], average: null, highest: null })
  })
  it('begins where the workout did before it was paused', () => {
    expect(workoutTimes({ start: at(17, 30), end: at(18), pausedMs: 30 * 60_000 })).toEqual({
      start: at(17),
      end: at(18)
    })
    for (const w of [null, {}, { start: at(17) }, { start: at(17), end: at(17) }]) expect(workoutTimes(w)).toBeNull()
  })
})

describe('the resting heart rate over months', () => {
  const days = (from: number, bpm: number[], app = 0) =>
    bpm.map((b, i) => ({ day: `2026-06-${String(from + i).padStart(2, '0')}`, bpm: b, app }))
  const lines = (d: Parameters<typeof restingLine>[0]) => restingLine(d).map(p => p.line)
  it('is the average of a week, from three days on, in whatever order they come', () => {
    expect(lines(days(1, [60, 62, 58, 60]))).toEqual([null, null, 60, 60])
    // The eighth day has let go of the first.
    expect(lines(days(1, [130, 60, 60, 60, 60, 60, 60, 60])).at(-1)).toBe(60)
    expect(restingLine(days(1, [60, 62, 58]).reverse()).map(p => p.day.slice(-2))).toEqual(['01', '02', '03'])
  })
  it('begins anew after more than three days without any, and fills nothing in', () => {
    const got = restingLine([...days(1, [60, 60, 60]), ...days(12, [50, 50, 50])])
    expect(got.map(p => p.line)).toEqual([null, null, 60, null, null, 50])
    expect(got.map(p => p.hole)).toEqual([false, false, false, false, false, true])
    const next = (...more: Parameters<typeof restingLine>[0][]) =>
      restingLine([...days(1, [60, 60, 60]), ...more.flat()]).at(-1)
    expect(next(days(7, [56]))).toMatchObject({ line: 59, hole: false })
    expect(next(days(8, [54]))).toMatchObject({ line: 58, hole: true })
    // Few days, but none of the holes between them is a long one.
    expect(next(days(7, [60]), days(11, [60]), days(15, [60, 60]))).toMatchObject({ line: 60, hole: false })
    expect(lines([...days(1, [60]), ...days(8, [60]), ...days(15, [60])])).toEqual([null, null, null])
    expect(lines([])).toEqual([])
  })
  it('has the holes of each app, also where the other one measured', () => {
    const got = restingLine([...days(1, [60, 60, 60]), ...days(4, [70, 70, 70, 70, 70], 1), ...days(9, [60, 60, 60])])
    expect(got.filter(p => p.line !== null).map(p => [p.day.slice(-2), p.app, p.hole])).toEqual([
      ['03', 0, false],
      ['06', 1, false],
      ['07', 1, false],
      ['08', 1, false],
      ['11', 0, true]
    ])
  })
  it('never averages two apps together', () => {
    const got = restingLine([...days(1, [60, 60, 60]), ...days(4, [70, 70, 70], 1), ...days(7, [60])])
    expect(got.map(p => [p.app, p.line])).toEqual([
      [0, null],
      [0, null],
      [0, 60],
      [1, null],
      [1, null],
      [1, 70],
      [0, 60]
    ])
  })
})

describe('weeks and months', () => {
  const day = (d: string, moderate: number): HeartDay => ({
    day: d,
    measured: 1000,
    minutes: { ...noMinutes(), rest: [moderate, 0, 0], lifting: [0, moderate, 0] }
  })
  const days = [
    day('2026-05-31', 1),
    day('2026-06-01', 2),
    day('2026-06-07', 4),
    day('2026-06-08', 8),
    day('2026-06-10', 16)
  ]
  const opts = {
    today: '2026-06-10',
    weekStart: 1,
    count: 2,
    reach: { first: '2026-05-01', last: '2026-06-10', minutes: 600 }
  }
  it('add up to their days, and a day without readings is no zero in how much was measured', () => {
    const [before, now] = heartPeriods(days, 'week', opts)
    expect(before).toMatchObject({ from: '2026-06-01', to: '2026-06-07', measured: 2000, possible: 7 * 1440 })
    expect(before?.minutes).toEqual({ lifting: [0, 6, 0], activity: [0, 0, 0], rest: [6, 0, 0] })
    // The week that runs has had two whole days and ten hours.
    expect(now).toMatchObject({ from: '2026-06-08', to: '2026-06-14', measured: 2000, possible: 2 * 1440 + 600 })
    expect(now?.minutes.rest).toEqual([24, 0, 0])
  })
  it('begin where the profile’s week does, and months at their own ends', () => {
    expect(heartPeriods(days, 'week', { ...opts, weekStart: 0 }).map(p => [p.from, p.minutes.rest[0]])).toEqual([
      ['2026-05-31', 3],
      ['2026-06-07', 28]
    ])
    expect(heartPeriods(days, 'month', opts).map(p => [p.from, p.to, p.minutes.rest[0]])).toEqual([
      ['2026-05-01', '2026-05-31', 1],
      ['2026-06-01', '2026-06-30', 30]
    ])
  })
  it('has no more time than there can be readings of: from the first day to the last upload', () => {
    const possible = (first: string, last: string) =>
      heartPeriods(days, 'week', { ...opts, reach: { first, last, minutes: 600 } }).map(p => p.possible)
    expect(possible('2026-06-04', '2026-06-09')).toEqual([4 * 1440, 1440 + 600])
    expect(possible('2026-05-01', '2026-06-05')).toEqual([4 * 1440 + 600, 0])
    expect(possible('2026-06-10', '2026-06-10')).toEqual([0, 600])
  })
})
