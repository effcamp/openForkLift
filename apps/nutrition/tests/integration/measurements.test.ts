import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as list, POST as add } from '@/app/api/v1/measurements/route'
import { DELETE as del } from '@/app/api/v1/measurements/[id]/route'
import { GET as exportAll } from '@/app/api/v1/me/export/route'

let h: Awaited<ReturnType<typeof freshDb>>
let mia: Awaited<ReturnType<typeof signUp>>
let ben: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  mia = await signUp('mia')
  ben = await signUp('ben')
})
afterAll(() => h.close())

const range = '/x?from=2026-01-01&to=2026-12-31'

describe('body measurements', () => {
  it('one value per kind and day; logging again corrects it', async () => {
    expect((await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'waist', value: 82 } })).status).toBe(201)
    await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'waist', value: 81.5 } })
    await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'bodyFat', value: 24 } })
    const r = await call(list, 'GET', range, { cookie: mia.cookie })
    expect(r.json.items.map((i: { kind: string; value: number }) => [i.kind, i.value])).toEqual([['bodyFat', 24], ['waist', 81.5]])
  })
  it('rejects nonsense', async () => {
    expect((await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'bodyFat', value: 180 } })).status).toBe(400)
    expect((await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'ears', value: 10 } })).status).toBe(400)
    expect((await call(add, 'POST', '/x', { cookie: mia.cookie, body: { date: '2026-10-01', kind: 'waist', value: -3 } })).status).toBe(400)
  })
  it('is private and deletable, and stays out of the food export (the gym\'s records have it)', async () => {
    expect((await call(list, 'GET', range, { cookie: ben.cookie })).json.items).toEqual([])
    const [waist] = (await call(list, 'GET', range, { cookie: mia.cookie })).json.items.filter((i: { kind: string }) => i.kind === 'waist')
    expect((await call(del, 'DELETE', '/x', { cookie: ben.cookie, params: { id: waist.id } })).status).toBe(404)
    const ex = await call(exportAll, 'GET', '/x', { cookie: mia.cookie })
    expect(ex.json).not.toHaveProperty('bodyMeasurements')
    expect((await call(del, 'DELETE', '/x', { cookie: mia.cookie, params: { id: waist.id } })).status).toBe(200)
    expect((await call(list, 'GET', range, { cookie: mia.cookie })).json.items).toHaveLength(1)
  })
})
