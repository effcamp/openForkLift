// What the iPhone app reads from a real server: the health answer its server picker checks, and a
// diary day as Apple Health gets it (lib/client/appleHealth.ts).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as health } from '@/app/api/v1/health/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { GET as getDay } from '@/app/api/v1/diary/[date]/route'
import { classifyHealth } from '../../mobile/shell/server'
import { dayHealthValues } from '@/lib/client/appleHealth'

let h: Awaited<ReturnType<typeof freshDb>>
let ana: Awaited<ReturnType<typeof signUp>>
const DATE = '2026-10-20'

beforeAll(async () => {
  h = await freshDb()
  ana = await signUp('ana')
})
afterAll(async () => h.close())

describe('the iPhone app and this server', () => {
  it('the server picker recognises this server', async () => {
    const res = await health()
    expect(res.status).toBe(200)
    expect(classifyHealth(res.status, await res.json())).toBe('ok')
  })

  it('a diary day becomes the Apple Health values', async () => {
    const quick = (nutrients: Record<string, number>, mealSlot: string) =>
      call(add, 'POST', '/x', { cookie: ana.cookie, body: { date: DATE, mealSlot, custom: { name: 'Meal', nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
    expect((await quick({ energy: 600, protein: 40, carbohydrate: 60, fat: 20, fibre: 8 }, 'breakfast')).status).toBe(201)
    expect((await quick({ energy: 850.44, protein: 55.55, fat: 30, sodium: 900 }, 'lunch')).status).toBe(201)
    const r = await call(getDay, 'GET', `/api/v1/diary/${DATE}`, { cookie: ana.cookie, params: { date: DATE } })
    expect(r.status).toBe(200)
    const v = dayHealthValues(r.json)
    expect(v).toMatchObject({ energy: 1450.4, protein: 95.6, carbohydrate: 60, fat: 50, fibre: 8, sodium: 900 })
    expect(v.sugars).toBeUndefined()
    expect(v.water).toBeUndefined()
  })
})
