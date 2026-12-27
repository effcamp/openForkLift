import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDb, run, signUp, userOf } from '../helpers'
import { useTrainingSource } from '@/modules/training/source'
import type { State } from '@forklift/core/model'
import { today as todayIn } from '@forklift/core/time'
import { chooseFixedWeek, startPass } from '@forklift/core/rotation'
import { trainingPlan } from '@forklift/core/training-days'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await run(alice, 'targets.set', { effectiveFrom: '2026-10-01', targets: { energy: 2500, protein: 170, carbohydrate: 280, fat: 80 } })
  await run(alice, 'me.update', { settings: { dayTargets: { enabled: true, source: 'weekdays', weekdays: [1, 3, 5], extraKcal: 200 } } })
})
afterAll(() => h.close())

describe('training-day targets through the API', () => {
  it('a Monday is a training day, a Sunday a rest day; the base stays what was set', async () => {
    const mon = await run(alice, 'targets.get', { date: '2026-10-19' })
    expect(mon.json.current).toMatchObject({ energy: 2700, carbohydrate: 330, protein: 170 })
    expect(mon.json.base).toMatchObject({ energy: 2500 })
    expect(mon.json.day).toEqual({ training: true, delta: 200 })
    const sun = await run(alice, 'targets.get', { date: '2026-10-18' })
    expect(sun.json.day).toEqual({ training: false, delta: -150 })
  })
  it('history judges each day by its own target', async () => {
    const r = await run(alice, 'analytics.history', { from: '2026-10-12', to: '2026-10-18' })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2700, 2350, 2700, 2350, 2700, 2350, 2350])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
  })
  it('a custom week: each weekday its own amount, and a week that does not have seven days is refused', async () => {
    const perDay = [0, -100, -100, -100, -100, -100, 500]
    const ok = await run(alice, 'me.update', { settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay } } })
    expect(ok.status).toBe(200)
    const sat = await run(alice, 'targets.get', { date: '2026-10-24' })
    expect(sat.json.current).toMatchObject({ energy: 3000, carbohydrate: 405, protein: 170 })
    expect(sat.json.day).toEqual({ training: null, delta: 500 })
    const r = await run(alice, 'analytics.history', { from: '2026-10-12', to: '2026-10-18' })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2400, 2400, 2400, 2400, 2400, 3000, 2500])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
    const bad = await run(alice, 'me.update', { settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay: [0, 100] } } })
    expect(bad.status).toBe(400)
  })
})

// The plan behind the gym's training days starts on the person's today, not the server's (#92).
// 21:05 on Monday 2026-12-14 in Halifax is already Tuesday the 15th in UTC.
describe('training days from the gym, in the evening west of Greenwich', () => {
  beforeAll(async () => {
    useTrainingSource({ state: async () => ({ workouts: [] }), plan: async (from) => trainingPlan({ routines: [{ id: 'r1', name: 'Push', ex: [] }], week: { 1: ['r1'] }, workouts: [] }, from) })
    await run(alice, 'me.update', { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-15T01:05:00Z'))
  })
  afterAll(() => { vi.useRealTimers(); useTrainingSource(null) })

  it('a Monday planned in the gym is still a training day at 21:05 on Monday', async () => {
    const r = await run(alice, 'targets.get', { date: '2026-12-14' })
    expect(r.json.day.training).toBe(true)
  })
  it('a past day asked about keeps working from the server\'s today', async () => {
    const r = await run(alice, 'targets.get', { date: '2026-12-08' })
    expect(r.json.day.training).toBe(false)
  })
})

// Weekdays saved from before a loop (Monday, Wednesday and Friday) are not its days (#611).
describe('training days while a loop runs', () => {
  const day = 24 * 3600_000
  const wed = '2026-12-16'
  let S: State
  let carol: Awaited<ReturnType<typeof signUp>>
  const deltas = async (from: string, to: string, who = carol) => {
    const { json } = (await run(who, 'analytics.history', { from, to })) as { json: { days: { targets: { energy: number } }[] } }
    return json.days.map((d) => d.targets.energy - 2500)
  }
  beforeAll(async () => {
    carol = await signUp('carol')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${wed}T12:00:00Z`))
    S = {
      routines: ['a', 'b'].map((id) => ({ id, name: id, ex: [] })),
      week: { 1: ['a'], 3: ['b'], 5: ['a'] },
      dayPlan: {},
      workouts: [{ id: 'w1', d: '2026-12-14', start: Date.now() - 2 * day, end: Date.now() - 2 * day + 1, routineIds: ['a'], entries: [] }],
      rotation: { id: 'r', sequence: ['a', 'b'], label: '' },
    }
    useTrainingSource({ state: async () => ({ workouts: S.workouts }), plan: async (from) => trainingPlan(S, todayIn('UTC'), from) })
    await run(carol, 'targets.set', { effectiveFrom: '2026-10-01', targets: { energy: 2500, carbohydrate: 280 } })
    await run(carol, 'me.update', { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } })
  })
  afterAll(() => { vi.useRealTimers(); useTrainingSource(null) })

  it('fixed weekdays first: nothing is noted', async () => {
    expect(await deltas('2026-12-13', wed)).toEqual([-150, 200, -150, 200])
    expect((await userOf(carol)).settings.loopWeeks).toBeUndefined()
  })
  it('a loop starts: today is open, a planned day counts, and the days gone by keep what they had', async () => {
    startPass(S, wed, Date.now())
    S.weekTarget = 5
    S.dayPlan = { '2026-12-18': 'a' }
    expect(await deltas('2026-12-13', '2026-12-18')).toEqual([-150, 200, -150, -500, -500, 200])
    // what the app saves of the settings leaves the note alone
    await run(carol, 'me.update', { settings: { mealSlots: [{ id: 'm', name: 'Meal' }] } })
    expect((await userOf(carol)).settings.loopWeeks).toEqual([
      { from: '', loop: false, perWeek: 3 },
      { from: wed, loop: true, perWeek: 5 },
    ])
  })
  it('a day asked about beside today reads the same, and two asked at once note one thing', async () => {
    const at = await Promise.all(['2026-12-15', wed].map((date) => run(carol, 'targets.get', { date })))
    expect(at).toMatchObject([{ json: { day: { training: false } } }, { json: { day: { training: false } } }])
  })
  it('a workout makes today a training day', async () => {
    S.workouts = [...S.workouts, { id: 'w2', d: wed, start: Date.now(), end: Date.now() + 1, routineIds: ['a'], entries: [] }]
    expect(await deltas(wed, wed)).toEqual([200])
  })
  it('without workouts a week set, the food setup says how many', async () => {
    S.weekTarget = null
    const profile = { goal: 'maintain', sex: 'male', birthYear: 1990, heightCm: 180, everyday: 'mixed', trainingDays: 2 }
    await run(carol, 'me.update', { settings: { profile } })
    expect(await deltas('2026-12-17', '2026-12-17')).toEqual([-80])
  })
  it('yesterday opened by itself, and rest days set by hand, stay as they were when a loop starts and stops', async () => {
    const dana = await signUp('dana')
    await run(dana, 'targets.set', { effectiveFrom: '2026-10-01', targets: { energy: 2500, carbohydrate: 280 } })
    await run(dana, 'me.update', { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } })
    const was = S
    const on = async (date: string) => ((await run(dana, 'targets.get', { date })) as { json: { day: unknown } }).json.day
    // Monday was planned and not trained; the weekend is set to rest, which counts in the week's number
    S = { ...was, workouts: [], queue: null, weekTarget: 4, dayPlan: { '2026-12-19': 'rest', '2026-12-20': 'rest' } }
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
    const gone = async () => [await on('2026-12-14'), (await deltas('2026-12-10', '2026-12-15', dana)).slice(0, -1)]
    const before = await gone()
    expect(before).toEqual([{ training: true, delta: 200 }, [-500, -500, -500, -500, -500]])
    startPass(S, '2026-12-15', Date.now())
    expect(await gone()).toEqual(before)
    S.dayPlan = { '2026-12-18': 'a' }
    expect(await gone()).toEqual(before)
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'))
    expect(await on('2026-12-16')).toEqual({ training: false, delta: -267 })
    chooseFixedWeek(S, '2026-12-17')
    expect(await on('2026-12-16')).toEqual({ training: false, delta: -267 })
    S = was
    vi.setSystemTime(new Date(`${wed}T12:00:00Z`))
  })
  it('the loop is switched off: the weekdays count again from that day, and its days stay as they were', async () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    await run(carol, 'me.update', { settings: { profile: { goal: 'maintain', sex: 'male', birthYear: 1990, heightCm: 180, everyday: 'mixed', trainingDays: 3 } } })
    S.weekTarget = 5
    expect(await deltas('2026-12-17', '2026-12-20')).toEqual([-80, -80, -80, -500])
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    chooseFixedWeek(S, '2026-12-21')
    expect(await deltas('2026-12-13', '2026-12-23')).toEqual([-150, 200, -150, 200, -80, -80, -80, -500, 200, -150, 200])
  })
})
