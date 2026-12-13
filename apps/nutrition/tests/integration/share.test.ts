import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as share } from '@/app/api/v1/share/route'
import { POST as createToken } from '@/app/api/v1/me/tokens/route'
import { DELETE as revoke } from '@/app/api/v1/me/tokens/[id]/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { GET as me, PATCH as patchMe } from '@/app/api/v1/me/route'
import { POST as measure } from '@/app/api/v1/measurements/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { displayName: 'Alice Example' } })
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-15', mealSlot: 'lunch', custom: { name: 'Chicken rice', nutrients: { energy: 650, protein: 48 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await call(measure, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-15', kind: 'waist', value: 80 } })
})
afterAll(() => h.close())

describe('coach share link', () => {
  it('shows days, foods and totals read-only, and stops working when revoked', async () => {
    const tok = await call(createToken, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Coach link', scopes: ['coach:read'] } })
    const auth = { authorization: `Bearer ${tok.json.token}` }
    const r = await call(share, 'GET', '/x?from=2026-10-14&to=2026-10-16', { headers: auth })
    expect(r.status).toBe(200)
    expect(r.json.name).toBe('Alice')
    expect(r.json.days).toHaveLength(3)
    expect(r.json.days[1]).toMatchObject({ date: '2026-10-15', logged: true, energy: 650, foods: [{ name: 'Chicken rice', meal: 'Lunch', protein: 48 }] })
    expect(r.json.measurements).toEqual([{ date: '2026-10-15', kind: 'waist', value: 80 }])
    // the link cannot write, and cannot read the account itself
    expect((await call(add, 'POST', '/x', { headers: auth, body: { date: '2026-10-16', mealSlot: 'lunch', custom: { name: 'x', nutrients: { energy: 1 } }, amount: 1, unit: 'serving' } })).status).toBe(403)
    expect((await call(me, 'GET', '/x', { headers: auth })).status).toBe(403)
    await call(revoke, 'DELETE', '/x', { cookie: alice.cookie, params: { id: tok.json.record.id } })
    expect((await call(share, 'GET', '/x', { headers: auth })).status).toBe(401)
  })
  it('adds the openGym sessions of each day and the lift trends when linked', async () => {
    const { opengymLinks } = await import('@/db/schema')
    const bench = (e: number) => [{ id: '0025', key: 'bench', name: null, e1rm: e }]
    await h.db.insert(opengymLinks).values({
      userId: alice.id, baseUrl: 'http://127.0.0.1:9', token: 't',
      workouts: [
        { d: '2026-09-20', name: 'Push', minutes: 60, sets: 16, prs: 0, lifts: bench(100) },
        { d: '2026-10-15', name: 'Push', minutes: 55, sets: 15, prs: 0, volumeKg: 4200, lifts: bench(104) },
      ],
    })
    const tok = await call(createToken, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Coach link', scopes: ['coach:read'] } })
    const r = await call(share, 'GET', '/x?from=2026-10-14&to=2026-10-16', { headers: { authorization: `Bearer ${tok.json.token}` } })
    expect(r.json.days[1].training).toEqual([{ name: 'Push', minutes: 55, sets: 15, volumeKg: 4200 }])
    expect(r.json.days[0].training).toEqual([])
    expect(r.json.lifts).toEqual([{ key: 'bench', name: null, before: 100, now: 104, pct: 4 }])
    await h.db.delete(opengymLinks)
  })

  it('a summary token is not a coach link', async () => {
    const tok = await call(createToken, 'POST', '/x', { cookie: alice.cookie, body: { name: 'app', scopes: ['summary:read'] } })
    expect((await call(share, 'GET', '/x', { headers: { authorization: `Bearer ${tok.json.token}` } })).status).toBe(403)
  })
})
