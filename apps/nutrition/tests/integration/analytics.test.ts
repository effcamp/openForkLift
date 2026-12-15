import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp, userOf, type Person } from '../helpers'
import { isoWeek, rings } from '@/modules/analytics/service'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>

const quick = (who: Person, date: string, nutrients: Record<string, number>, mealSlot = 'lunch') =>
  run(who, 'diary.add', { date, mealSlot, custom: { name: 'Meal', nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom' })

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  await run(alice, 'targets.set', { effectiveFrom: '2026-09-01', targets: { energy: 2400, protein: 160 } })
  await quick(alice, '2026-10-05', { energy: 2000, protein: 150, carbohydrate: 200, fat: 60 })
  await quick(alice, '2026-10-05', { energy: 500, protein: 30, carbohydrate: 50, fat: 20 }, 'dinner')
  await quick(alice, '2026-10-06', { energy: 1800, protein: 120 }) // no carbs/fat known
  await quick(alice, '2026-10-06', { protein: 20 }, 'snacks') // energy unknown -> incomplete day
  await quick(alice, '2026-10-08', { energy: 2200, protein: 140, carbohydrate: 220, fat: 70 })
  await quick(bob, '2026-10-05', { energy: 9999 })
})
afterAll(() => h.close())

describe('history', () => {
  it('returns every day in the range with logged/incomplete markers and targets', async () => {
    const r = await run(alice, 'analytics.history', { from: '2026-10-04', to: '2026-10-08' })
    expect(r.status).toBe(200)
    const days = r.json.days
    expect(days.map((d: { date: string }) => d.date)).toEqual(['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'])
    expect(days[0].logged).toBe(false)
    expect(days[1].food.energy).toBe(2500)
    expect(days[1].meals).toBe(2)
    expect(days[1].incomplete).toBe(false)
    expect(days[1].targets).toEqual({ energy: 2400, protein: 160 })
    expect(days[2].incomplete).toBe(true)
    expect(days[2].partial).toContain('energy')
    expect(r.json.consistency).toMatchObject({ days: 5, loggedDays: 3, currentStreak: 1, incompleteDays: 1 })
  })
  it('does not reset the streak while the last day of the range is still empty', async () => {
    const r = await run(alice, 'analytics.history', { from: '2026-10-04', to: '2026-10-09' })
    expect(r.json.consistency.currentStreak).toBe(1)
    const gap = await run(alice, 'analytics.history', { from: '2026-10-04', to: '2026-10-10' })
    expect(gap.json.consistency.currentStreak).toBe(0)
  })
  it('averages over logged days only and labels them', async () => {
    const r = await run(alice, 'analytics.history', { from: '2026-10-05', to: '2026-10-11' })
    const week = r.json.weeks.find((w: { period: string }) => w.period === '2026-W41')
    expect(week.days).toBe(7)
    expect(week.loggedDays).toBe(3)
    expect(week.incompleteDays).toBe(1)
    expect(week.average.energy).toBeCloseTo((2500 + 1800 + 2200) / 3)
    expect(r.json.months[0].period).toBe('2026-10')
  })
  it('isolates users and validates ranges', async () => {
    const r = await run(bob, 'analytics.history', { from: '2026-10-05', to: '2026-10-05' })
    expect(r.json.days[0].food.energy).toBe(9999)
    expect((await run(alice, 'analytics.history', { from: '2026-10-09', to: '2026-10-01' })).status).toBe(400)
    expect((await run(alice, 'analytics.history', { from: '2020-01-01', to: '2026-01-01' })).status).toBe(400)
  })
  it('computes ISO weeks', () => {
    expect(isoWeek('2026-10-05')).toBe('2026-W41')
    expect(isoWeek('2026-01-01')).toBe('2026-W01')
    expect(isoWeek('2027-01-01')).toBe('2026-W53')
  })
})

describe('rings', () => {
  it('gives energy and macros per day against that day\'s targets', async () => {
    const r = await rings(h.db, await userOf(alice), '2026-10-04', '2026-10-06')
    const [d4, d5, d6] = r
    expect(d4).toMatchObject({ date: '2026-10-04', logged: false, values: {}, targets: { energy: 2400, protein: 160 } })
    expect(d5).toMatchObject({ logged: true, values: { energy: 2500, protein: 180, carbohydrate: 250, fat: 80 }, partial: [] })
    // the snack without energy makes the day's energy a lower bound
    expect(d6.values).toMatchObject({ energy: 1800, protein: 140 })
    expect(d6.partial).toContain('energy')
    const other = await rings(h.db, await userOf(bob), '2026-10-05', '2026-10-05')
    expect(other[0]).toMatchObject({ values: { energy: 9999 }, targets: {} })
    // days before the first targets are measured against those first targets
    const early = await rings(h.db, await userOf(alice), '2026-08-30', '2026-08-30')
    expect(early[0].targets).toEqual({ energy: 2400, protein: 160 })
  })
})

describe('history over a year', () => {
  it('gives every day of the year and the same totals as a short range', async () => {
    const year = await run(alice, 'analytics.history', { from: '2025-10-09', to: '2026-10-08' })
    const week = await run(alice, 'analytics.history', { from: '2026-10-04', to: '2026-10-08' })
    expect(year.status).toBe(200)
    expect(year.json.days).toHaveLength(365)
    const pick = (days: { date: string; food: unknown; logged: boolean }[]) => days.filter((d) => d.logged).map((d) => [d.date, d.food])
    expect(pick(year.json.days)).toEqual(pick(week.json.days))
  })
})
