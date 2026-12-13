import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { idempotencyKeys } from '@/db/schema'
import { proteinNudgeTick, weighInTick } from '@/modules/push/service'
import { POST as addWeight } from '@/app/api/v1/body-weights/route'

let h: Awaited<ReturnType<typeof freshDb>>
let pia: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  pia = await signUp('pia')
  await call(putTargets, 'PUT', '/x', { cookie: pia.cookie, body: { effectiveFrom: '2026-10-01', targets: { energy: 2000, protein: 140 } } })
  await call(patchMe, 'PATCH', '/x', { cookie: pia.cookie, body: { settings: { proteinNudge: { enabled: true, time: '19:00' } } } })
})
afterAll(() => h.close())

const claimed = async (d: string) => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, pia.id), eq(idempotencyKeys.key, `push:protein:${d}`)))).length
const eat = (date: string, protein: number) => call(addEntry, 'POST', '/x', { cookie: pia.cookie, body: { date, mealSlot: 'lunch', custom: { name: 'x', nutrients: { energy: 500, protein } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })

describe('evening protein check', () => {
  it('once, at the chosen time, when protein is well short on a day with food', async () => {
    await eat('2026-10-19', 60)
    await proteinNudgeTick(h.db, new Date('2026-10-19T16:00:00Z')) // 18:00 in Zurich: not yet
    expect(await claimed('2026-10-19')).toBe(0)
    await proteinNudgeTick(h.db, new Date('2026-10-19T17:05:00Z'))
    await proteinNudgeTick(h.db, new Date('2026-10-19T17:10:00Z'))
    expect(await claimed('2026-10-19')).toBe(1)
  })
  it('not when nearly there, and not on an empty day', async () => {
    await eat('2026-10-20', 120)
    await proteinNudgeTick(h.db, new Date('2026-10-20T17:05:00Z'))
    expect(await claimed('2026-10-20')).toBe(0)
    await proteinNudgeTick(h.db, new Date('2026-10-21T17:05:00Z'))
    expect(await claimed('2026-10-21')).toBe(0)
  })

  it('a glass of water is not a day with food', async () => {
    await call(addEntry, 'POST', '/x', { cookie: pia.cookie, body: { date: '2026-10-22', mealSlot: 'drinks', custom: { name: 'Water', nutrients: { energy: 0 } }, amount: 1, unit: 'serving', sourceKind: 'drink' } })
    await proteinNudgeTick(h.db, new Date('2026-10-22T17:05:00Z'))
    expect(await claimed('2026-10-22')).toBe(0)
  })
})

describe('morning weigh-in reminder', () => {
  it('once, at the chosen time, only without a weigh-in that day', async () => {
    await call(patchMe, 'PATCH', '/x', { cookie: pia.cookie, body: { settings: { weighInReminder: { enabled: true, time: '07:00' } } } })
    const weighClaimed = async (d: string) => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, pia.id), eq(idempotencyKeys.key, `push:weigh:${d}`)))).length
    await weighInTick(h.db, new Date('2026-10-19T05:05:00Z')) // 07:05 in Zurich
    await weighInTick(h.db, new Date('2026-10-19T05:10:00Z'))
    expect(await weighClaimed('2026-10-19')).toBe(1)
    await call(addWeight, 'POST', '/x', { cookie: pia.cookie, body: { date: '2026-10-20', weightKg: 64 } })
    await weighInTick(h.db, new Date('2026-10-20T05:05:00Z'))
    expect(await weighClaimed('2026-10-20')).toBe(0)
  })
})

