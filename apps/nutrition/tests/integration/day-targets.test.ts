import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as getTargets, PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { GET as history } from '@/app/api/v1/analytics/history/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { useTrainingSource } from '@/modules/training/source'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await call(putTargets, 'PUT', '/x', {
    cookie: alice.cookie,
    body: { effectiveFrom: '2026-10-01', targets: { energy: 2500, protein: 170, carbohydrate: 280, fat: 80 } }
  })
  await call(patchMe, 'PATCH', '/x', {
    cookie: alice.cookie,
    body: { settings: { dayTargets: { enabled: true, source: 'weekdays', weekdays: [1, 3, 5], extraKcal: 200 } } }
  })
})
afterAll(() => h.close())

describe('training-day targets through the API', () => {
  it('a Monday is a training day, a Sunday a rest day; the base stays what was set', async () => {
    const mon = await call(getTargets, 'GET', '/x?date=2026-10-19', { cookie: alice.cookie })
    expect(mon.json.current).toMatchObject({ energy: 2700, carbohydrate: 330, protein: 170 })
    expect(mon.json.base).toMatchObject({ energy: 2500 })
    expect(mon.json.day).toEqual({ training: true, delta: 200 })
    const sun = await call(getTargets, 'GET', '/x?date=2026-10-18', { cookie: alice.cookie })
    expect(sun.json.day).toEqual({ training: false, delta: -150 })
  })
  it('history judges each day by its own target', async () => {
    const r = await call(history, 'GET', '/x?from=2026-10-12&to=2026-10-18', { cookie: alice.cookie })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2700, 2350, 2700, 2350, 2700, 2350, 2350])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
  })
  it('a custom week: each weekday its own amount, and a week that does not have seven days is refused', async () => {
    const perDay = [0, -100, -100, -100, -100, -100, 500]
    const ok = await call(patchMe, 'PATCH', '/x', {
      cookie: alice.cookie,
      body: { settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay } } }
    })
    expect(ok.status).toBe(200)
    const sat = await call(getTargets, 'GET', '/x?date=2026-10-24', { cookie: alice.cookie })
    expect(sat.json.current).toMatchObject({ energy: 3000, carbohydrate: 405, protein: 170 })
    expect(sat.json.day).toEqual({ training: null, delta: 500 })
    const r = await call(history, 'GET', '/x?from=2026-10-12&to=2026-10-18', { cookie: alice.cookie })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2400, 2400, 2400, 2400, 2400, 3000, 2500])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
    const bad = await call(patchMe, 'PATCH', '/x', {
      cookie: alice.cookie,
      body: {
        settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay: [0, 100] } }
      }
    })
    expect(bad.status).toBe(400)
  })
})

// The plan behind the gym's training days starts on the person's today, not the server's (#92).
// 21:05 on Monday 2026-12-14 in Halifax is already Tuesday the 15th in UTC.
describe('training days from the gym, in the evening west of Greenwich', () => {
  beforeAll(async () => {
    useTrainingSource({
      state: async () => ({ routines: [{ id: 'r1', name: 'Push' }], week: { 1: ['r1'] }, workouts: [] })
    })
    await call(patchMe, 'PATCH', '/x', {
      cookie: alice.cookie,
      body: { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } }
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-15T01:05:00Z'))
  })
  afterAll(() => {
    vi.useRealTimers()
    useTrainingSource(null)
  })

  it('a Monday planned in the gym is still a training day at 21:05 on Monday', async () => {
    const r = await call(getTargets, 'GET', '/x?date=2026-12-14', { cookie: alice.cookie })
    expect(r.json.day.training).toBe(true)
  })
  it("a past day asked about keeps working from the server's today", async () => {
    const r = await call(getTargets, 'GET', '/x?date=2026-12-08', { cookie: alice.cookie })
    expect(r.json.day.training).toBe(false)
  })
})
