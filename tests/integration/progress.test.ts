import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as progress } from '@/app/api/v1/me/progress/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { POST as weigh } from '@/app/api/v1/body-weights/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
})
afterAll(() => h.close())

describe('getting started', () => {
  it('ticks steps off from real data', async () => {
    expect((await call(progress, 'GET', '/x', { cookie: alice.cookie })).json).toEqual({ logged: false, loggedDays: 0, weighedIn: false, passkey: false, reminder: false, imported: false, opengym: null })
    await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-17', mealSlot: 'lunch', custom: { name: 'x', nutrients: { energy: 100 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
    await call(weigh, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-17', weightKg: 80 } })
    await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { weeklySummary: true } } })
    expect((await call(progress, 'GET', '/x', { cookie: alice.cookie })).json).toMatchObject({ logged: true, loggedDays: 1, weighedIn: true, reminder: true, passkey: false })
  })

  it('offers the openGym step only where an openGym may live, and ticks it once linked', async () => {
    const { opengymLinks } = await import('@/db/schema')
    const bob = await signUp('bob-og')
    await h.db.insert(opengymLinks).values({ userId: bob.id, baseUrl: 'http://127.0.0.1:9', token: 't' })
    expect((await call(progress, 'GET', '/x', { cookie: bob.cookie })).json.opengym).toBe('linked')
  })
})
