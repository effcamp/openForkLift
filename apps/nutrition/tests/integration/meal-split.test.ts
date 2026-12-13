import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { PATCH as patchMe } from '@/app/api/v1/me/route'

let h: Awaited<ReturnType<typeof freshDb>>
let ola: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  ola = await signUp('ola')
})
afterAll(() => h.close())

describe('meal split', () => {
  it('stores percentages per slot and refuses nonsense', async () => {
    const ok = await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { mealSplit: { enabled: true, pct: { breakfast: 25, lunch: 35, dinner: 30, snacks: 10 } } } } })
    expect(ok.status).toBe(200)
    expect(ok.json.user.settings.mealSplit.pct.lunch).toBe(35)
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { mealSplit: { enabled: true, pct: { lunch: 140 } } } } })).status).toBe(400)
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { mealSplit: { enabled: true, pct: { lunch: 12.5 } } } } })).status).toBe(400)
  })
})

describe('allergen settings', () => {
  it('accepts the 14 label allergens only', async () => {
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { allergens: ['milk', 'nuts'] } } })).json.user.settings.allergens).toEqual(['milk', 'nuts'])
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { allergens: ['kryptonite'] } } })).status).toBe(400)
  })
})
