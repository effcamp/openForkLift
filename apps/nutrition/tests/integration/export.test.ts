import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as exportMe } from '@/app/api/v1/me/export/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { csvCell } from '@/modules/account/csv'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  resetRateLimits()
  await call(add, 'POST', '/x', {
    cookie: alice.cookie,
    body: {
      date: '2026-10-14',
      mealSlot: 'lunch',
      custom: { name: 'Pasta, "al dente"', nutrients: { energy: 650, protein: 25 } },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom',
      estimated: true
    }
  })
  await call(add, 'POST', '/x', {
    cookie: alice.cookie,
    body: {
      date: '2026-10-15',
      mealSlot: 'breakfast',
      custom: { name: '=HYPERLINK("x")', nutrients: { energy: 100 } },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom'
    }
  })
})
afterAll(() => h.close())

describe('CSV export (B12)', () => {
  it('quotes and defuses cells', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell(undefined)).toBe('')
    expect(csvCell(1 / 3)).toBe('0.333')
  })
  it('exports the diary with one column per nutrient, unknown stays empty', async () => {
    const r = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=diary', { cookie: alice.cookie })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('text/csv')
    expect(r.headers.get('content-disposition')).toMatch(/forklift-food-diary-\d{4}-\d{2}-\d{2}\.csv/)
    const lines = (r.json as string).replace(/^﻿/, '').trim().split('\r\n')
    expect(lines[0]).toBe('date,meal,name,brand,amount,unit,grams_or_ml,estimated,energy_kcal,protein_g')
    expect(lines[1]).toBe('2026-10-14,lunch,"Pasta, ""al dente""",,1,serving,,true,650,25')
    expect(lines[2]).toMatch(/^2026-10-15,breakfast,"'=HYPERLINK\(""x""\)",/)
    expect(lines[2].endsWith(',100,')).toBe(true)
  })
  it('the JSON export includes check-ins and imports, and no passkeys', async () => {
    const r = await call(exportMe, 'GET', '/api/v1/me/export', { cookie: alice.cookie })
    expect(r.json).toMatchObject({ checkIns: [], imports: [] })
    expect(r.json).not.toHaveProperty('passkeys')
    expect(r.json).not.toHaveProperty('bodyWeights')
    expect(r.headers.get('content-disposition')).toMatch(/forklift-food-\d{4}-\d{2}-\d{2}\.json/)
  })
  it("exports the supplements taken, and nothing that is the gym's (weigh-ins, measurements, notes)", async () => {
    const i = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=intakes', { cookie: alice.cookie })
    expect(i.status).toBe(200)
    expect(i.headers.get('content-disposition')).toMatch(/forklift-food-intakes-\d{4}-\d{2}-\d{2}\.csv/)
    expect((i.json as string).replace(/^\uFEFF/, '').split('\r\n')[0]).toBe(
      'date,taken_at,supplement,servings,scheduled_time'
    )
    for (const kind of ['weights', 'measurements', 'notes', 'passwords']) {
      const bad = await call(exportMe, 'GET', `/api/v1/me/export?format=csv&kind=${kind}`, { cookie: alice.cookie })
      expect(bad.status, kind).toBe(400)
    }
  })
})
