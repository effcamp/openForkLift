import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { PUT as putNote } from '@/app/api/v1/diary/[date]/note/route'
import { GET as getDay } from '@/app/api/v1/diary/[date]/route'
import { GET as exportAll } from '@/app/api/v1/me/export/route'
import { GET as share } from '@/app/api/v1/share/route'
import { POST as createToken } from '@/app/api/v1/me/tokens/route'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>>
let eli: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
  eli = await signUp('eli')
})
afterAll(() => h.close())

const D = '2026-10-16'
const day = (who: typeof noa) => call(getDay, 'GET', '/x', { cookie: who.cookie, params: { date: D } })

describe('day notes', () => {
  it('one per day: write, rewrite, show on the day, keep it private', async () => {
    expect((await day(noa)).json.note).toBeNull()
    expect((await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: '  Dinner out  ' } })).json.note).toBe('Dinner out')
    await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: 'Dinner out, pizza' } })
    expect((await day(noa)).json.note).toBe('Dinner out, pizza')
    expect((await day(eli)).json.note).toBeNull()
  })
  it('reaches the export and the coach link', async () => {
    const ex = await call(exportAll, 'GET', '/x', { cookie: noa.cookie })
    expect((ex.json.dayNotes ?? ex.json.data?.dayNotes).map((n: { text: string }) => n.text)).toEqual(['Dinner out, pizza'])
    const tok = await call(createToken, 'POST', '/x', { cookie: noa.cookie, body: { name: 'Coach', scopes: ['coach:read'] } })
    const r = await call(share, 'GET', `/x?from=2026-10-15&to=${D}`, { headers: { authorization: `Bearer ${tok.json.token}` } })
    expect(r.json.days.find((d: { date: string }) => d.date === D).note).toBe('Dinner out, pizza')
  })
  it('an empty note removes it; nonsense dates and novels are refused', async () => {
    await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: '' } })
    expect((await day(noa)).json.note).toBeNull()
    expect((await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: 'soon' }, body: { text: 'x' } })).status).toBe(400)
    expect((await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: 'x'.repeat(1001) } })).status).toBe(400)
  })
})
