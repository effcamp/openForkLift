import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { idempotencyKeys } from '@/db/schema'
import { fastingTick, logReminderTick, weeklyTick, weekSummary } from '@/modules/push/service'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { weeklySummary: true, timezone: 'Europe/Zurich' } } })
})
afterAll(() => h.close())

describe('weekly summary', () => {
  it('counts logged days, averages them only, and protein days against that day\'s target', () => {
    const s = weekSummary([
      { date: '1', kcal: 2000, protein: 170, proteinTarget: 180 },
      { date: '2', kcal: 2400, protein: 120, proteinTarget: 180 },
      { date: '3', kcal: null, protein: null, proteinTarget: 180 },
      { date: '4', kcal: 2200, protein: 190, proteinTarget: null },
    ])
    expect(s).toEqual({ logged: 3, of: 4, avgKcal: 2200, proteinHit: 1, proteinDays: 2 })
  })
  it('goes out once on Sunday evening local time, never on other days', async () => {
    const claimed = async () => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, alice.id), eq(idempotencyKeys.key, 'push:week:2026-10-18')))).length
    await weeklyTick(h.db, new Date('2026-10-17T17:30:00Z')) // Saturday 19:30 in Zurich
    await weeklyTick(h.db, new Date('2026-10-18T16:30:00Z')) // Sunday 18:30
    expect(await claimed()).toBe(0)
    await weeklyTick(h.db, new Date('2026-10-18T17:30:00Z')) // Sunday 19:30
    await weeklyTick(h.db, new Date('2026-10-18T17:45:00Z'))
    expect(await claimed()).toBe(1)
  })
  it('fasting: one claim when the goal is reached, none before', async () => {
    await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { fasting: { enabled: true, goalHours: 16, startedAt: '2026-10-17T20:00:00.000Z', past: [] } } } })
    const key = 'push:fast:2026-10-17T20:00:00.000Z'
    const claimed = async () => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, alice.id), eq(idempotencyKeys.key, key)))).length
    await fastingTick(h.db, new Date('2026-10-18T10:00:00Z')) // 14 h
    expect(await claimed()).toBe(0)
    await fastingTick(h.db, new Date('2026-10-18T12:05:00Z')) // 16 h
    await fastingTick(h.db, new Date('2026-10-18T12:10:00Z'))
    expect(await claimed()).toBe(1)
  })
  it('evening reminder: only on a day with nothing logged, at the chosen time, once', async () => {
    await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { logReminder: { enabled: true, time: '20:00' } } } })
    const claimed = async (d: string) => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, alice.id), eq(idempotencyKeys.key, `push:log:${d}`)))).length
    await logReminderTick(h.db, new Date('2026-10-19T17:00:00Z')) // 19:00 in Zurich: too early
    expect(await claimed('2026-10-19')).toBe(0)
    await logReminderTick(h.db, new Date('2026-10-19T18:05:00Z'))
    await logReminderTick(h.db, new Date('2026-10-19T18:10:00Z'))
    expect(await claimed('2026-10-19')).toBe(1)
    await call(addEntry, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-20', mealSlot: 'lunch', custom: { name: 'x', nutrients: { energy: 100 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
    await logReminderTick(h.db, new Date('2026-10-20T18:05:00Z'))
    expect(await claimed('2026-10-20')).toBe(0)
  })
})
