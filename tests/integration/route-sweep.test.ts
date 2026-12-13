// Every API route, called the way a broken client or an attacker would: no session, malformed
// JSON, wrong types, made-up ids. Nothing may answer 500, and nothing but the public routes may
// answer without a session.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { call, freshDb, signUp } from '../helpers'
import { resetRateLimits } from '@/server/ratelimit'

const ROOT = join(__dirname, '../../src/app/api/v1')
// routes that reach out to other servers or wait on a model even with a valid body: no value in fuzzing them here
const SKIP = new Set(['integration/opengym/discover', 'integration/opengym/sync', 'push/test', 'admin/ai/test', 'admin/ai/models'])
// meant to work without a session
const PUBLIC = new Set(['health', 'sources', 'supplements/compounds', 'auth/login', 'auth/register', 'auth/logout', 'auth/config', 'auth/passkey', 'auth/passkey/options', 'integration/pair/redeem'])

function routes(dir = ROOT): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...routes(p))
    else if (name === 'route.ts') out.push(relative(ROOT, dir))
  }
  return out.sort()
}

const TOKEN_READS = new Set(['integration/summary', 'analytics/nutrients', 'analytics/patterns', 'analytics/sources', 'checkin'])
const BAD_BODIES: unknown[] = [null, [], 'text', 42, { date: '2026-02-30', amount: -1, id: 'x'.repeat(5000) }, { mealSlot: { $ne: 1 }, foodId: '../../etc', nutrients: { energy: 'NaN' } }]
const PARAMS = ['not-a-uuid', '00000000-0000-0000-0000-000000000000', "'; drop table users; --", '..%2F..', '9'.repeat(400)]

let h: Awaited<ReturnType<typeof freshDb>>
let user: Awaited<ReturnType<typeof signUp>>

beforeAll(async () => {
  // nothing here may leave the machine
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network disabled in this test') }))
  h = await freshDb()
  user = await signUp('sweep')
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await h.close()
})

const list = routes().filter((r) => !SKIP.has(r))

describe('route sweep', () => {
  it('finds the routes', () => expect(list.length).toBeGreaterThan(60))

  it.each(list)('%s: no session, no data, no 500', async (r) => {
    const mod = await import(`@/app/api/v1/${r}/route`)
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      if (typeof mod[m] !== 'function') continue
      const params = Object.fromEntries([...r.matchAll(/\[(\w+)\]/g)].map((x) => [x[1], PARAMS[1]]))
      const res = await call(mod[m], m, '/api/v1/' + r + '?from=2026-01-01&to=2026-01-07', { params, body: m === 'GET' || m === 'DELETE' ? undefined : {} })
      expect(res.status, `${m} ${r}`).toBeLessThan(500)
      if (!PUBLIC.has(r)) expect([400, 401, 403, 404, 405, 429], `${m} ${r} -> ${res.status}`).toContain(res.status)
    }
  })

  it.each(list)('%s: malformed input with a session never answers 500', async (r) => {
    const mod = await import(`@/app/api/v1/${r}/route`)
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      if (typeof mod[m] !== 'function') continue
      const keys = [...r.matchAll(/\[(\w+)\]/g)].map((x) => x[1])
      for (const p of keys.length ? PARAMS : [null]) {
        const params = Object.fromEntries(keys.map((k) => [k, p as string]))
        const bodies = m === 'GET' || m === 'DELETE' ? [undefined] : BAD_BODIES
        for (const b of bodies) {
          for (const qs of ['?from=2026-13-01&to=x&q=%00&page=-1&limit=99999', '?from=2026-01-01&to=2020-01-01', '']) {
            const res = await call(mod[m], m, '/api/v1/' + r + qs, { cookie: user.cookie, params, body: b })
            expect(res.status, `${m} ${r}${qs} params=${p} body=${JSON.stringify(b)?.slice(0, 60)} -> ${JSON.stringify(res.json)?.slice(0, 200)}`).toBeLessThan(500)
          }
        }
        // a body that is not JSON at all
        if (m !== 'GET' && m !== 'DELETE') {
          const req = new Request('http://localhost/api/v1/' + r, { method: m, headers: { cookie: user.cookie, 'content-type': 'application/json' }, body: '{"date":' })
          const res = await mod[m](req, { params: Promise.resolve(params) })
          expect(res.status, `${m} ${r} broken JSON`).toBeLessThan(500)
        }
      }
    }
  })
})

describe('one account never reaches another', () => {
  let alice: Awaited<ReturnType<typeof signUp>>
  let bob: Awaited<ReturnType<typeof signUp>>
  const ids: string[] = []
  const C = (path: string) => import(`@/app/api/v1/${path}/route`)
  const take = (v: unknown) => { if (typeof v === 'string') ids.push(v) }

  beforeAll(async () => {
    resetRateLimits() // the sweep above used up the sign-up allowance
    alice = await signUp('alice')
    bob = await signUp('bob')
    const a = { cookie: alice.cookie }
    const food = await call((await C('foods')).POST, 'POST', '/x', { ...a, body: { name: 'Alice secret bar', basisUnit: 'g', nutrients: { energy: 400, protein: 30, vitamin_c: 60, iron: 8 } } })
    expect(food.status).toBe(201)
    take(food.json.food.id)
    const e = await call((await C('diary/entries')).POST, 'POST', '/x', { ...a, body: { date: '2026-10-01', mealSlot: 'breakfast', foodId: food.json.food.id, amount: 50, unit: 'g' } })
    take(e.json.entry.id)
    const rec = await call((await C('recipes')).POST, 'POST', '/x', { ...a, body: { name: 'Alice stew', servings: 2, ingredients: [{ foodId: food.json.food.id, amount: 100, unit: 'g' }] } })
    take(rec.json.recipe?.id)
    const sm = await call((await C('saved-meals')).POST, 'POST', '/x', { ...a, body: { name: 'Alice breakfast', entryIds: [e.json.entry.id] } })
    take(sm.json.meal?.id)
    const s = await call((await C('supplements')).POST, 'POST', '/x', { ...a, body: { name: 'Alice powder', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [] } })
    take(s.json.supplement?.id)
    const st = await call((await C('stack')).POST, 'POST', '/x', { ...a, body: { supplementId: s.json.supplement.id, schedule: { times: ['08:00'], days: [], servings: 1 } } })
    take(st.json.item?.id ?? st.json.stack?.id ?? st.json.id)
    const it = await call((await C('intakes')).POST, 'POST', '/x', { ...a, body: { supplementId: s.json.supplement.id, servings: 1, date: '2026-10-01' } })
    take(it.json.intake?.id ?? it.json.item?.id)
    const bw = await call((await C('body-weights')).POST, 'POST', '/x', { ...a, body: { date: '2026-10-01', weightKg: 70 } })
    take(bw.json.item?.id)
    const ms = await call((await C('measurements')).POST, 'POST', '/x', { ...a, body: { date: '2026-10-01', kind: 'waist', value: 80 } })
    take(ms.json.item?.id)
    const sv = await call((await C('me/servings')).POST, 'POST', '/x', { ...a, body: { foodId: food.json.food.id, label: 'my bowl', quantity: 60, unit: 'g' } })
    take(sv.json.serving?.id)
    const tk = await call((await C('me/tokens')).POST, 'POST', '/x', { ...a, body: { name: 'x', scopes: ['summary:read'] } })
    take(tk.json.record?.id ?? tk.json.token?.id)
    expect(ids.length).toBeGreaterThanOrEqual(11)
  })

  it('every route with an id answers 4xx to the other account and leaks nothing', async () => {
    const before = await call((await C('me/export')).GET, 'GET', '/x', { cookie: alice.cookie })
    for (const r of list.filter((x) => x.includes('['))) {
      const mod = await C(r)
      const keys = [...r.matchAll(/\[(\w+)\]/g)].map((x) => x[1])
      for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        if (typeof mod[m] !== 'function') continue
        for (const id of ids) {
          const res = await call(mod[m], m, '/x', {
            cookie: bob.cookie,
            params: Object.fromEntries(keys.map((k) => [k, id])),
            body: m === 'GET' || m === 'DELETE' ? undefined : { date: '2026-10-02', mealSlot: 'lunch', amount: 2, active: false, name: 'Bob', servings: 1, items: [], ingredients: [], category: 'other', form: 'other', servingQuantity: 1, servingUnit: 'g' },
          })
          const leak = JSON.stringify(res.json ?? '')
          expect(res.status, `${m} ${r} id=${id} -> ${res.status} ${leak.slice(0, 160)}`).toBeGreaterThanOrEqual(400)
          expect(leak, `${m} ${r}`).not.toMatch(/Alice (secret|stew|breakfast|powder)|my bowl/)
        }
      }
    }
    const after = await call((await C('me/export')).GET, 'GET', '/x', { cookie: alice.cookie })
    for (const k of Object.keys(before.json)) if (k !== 'exportedAt') expect(after.json[k], k).toEqual(before.json[k])
  })

  it('search, barcode and lists never show the other account\'s own food', async () => {
    const s = await call((await C('foods')).GET, 'GET', '/x?q=Alice%20secret', { cookie: bob.cookie })
    expect(JSON.stringify(s.json)).not.toMatch(/Alice secret/)
    for (const r of ['foods/recent', 'favourites', 'recipes', 'saved-meals', 'stack', 'me/servings', 'me/tokens', 'body-weights', 'measurements', 'supplements']) {
      const res = await call((await C(r)).GET, 'GET', `/x?from=2026-09-01&to=2026-10-31&q=Alice`, { cookie: bob.cookie })
      expect(JSON.stringify(res.json), r).not.toMatch(/Alice (secret|stew|breakfast|powder)|my bowl/)
    }
  })

  it('a summary:read token reaches the summary and nothing else', async () => {
    const tk = await call((await C('me/tokens')).POST, 'POST', '/x', { cookie: alice.cookie, body: { name: 'og', scopes: ['summary:read'] } })
    const auth = { authorization: `Bearer ${tk.json.token}` }
    for (const r of list) {
      const mod = await C(r)
      const params = Object.fromEntries([...r.matchAll(/\[(\w+)\]/g)].map((x) => [x[1], ids[0]]))
      for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        if (typeof mod[m] !== 'function') continue
        const res = await call(mod[m], m, '/x?from=2026-09-01&to=2026-10-31&nutrient=vitamin_c&date=2026-10-01', { headers: auth, params, body: m === 'GET' || m === 'DELETE' ? undefined : {} })
        // the read-only views a linked app may use: totals only, never a food name
        if (m === 'GET' && TOKEN_READS.has(r)) {
          expect(res.status, r).toBe(200)
          expect(JSON.stringify(res.json), r).not.toMatch(/Alice secret/)
        } else if (!PUBLIC.has(r) && r !== 'sources' && r !== 'supplements/compounds') expect([400, 401, 403, 404], `${m} ${r} -> ${res.status}`).toContain(res.status)
      }
    }
  })
})
