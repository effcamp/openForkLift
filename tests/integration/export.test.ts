import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as exportMe } from '@/app/api/v1/me/export/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { POST as weigh } from '@/app/api/v1/body-weights/route'
import { csvCell } from '@/modules/account/csv'
import { POST as measure } from '@/app/api/v1/measurements/route'
import { PUT as putNote } from '@/app/api/v1/diary/[date]/note/route'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  resetRateLimits()
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-14', mealSlot: 'lunch', custom: { name: 'Pasta, "al dente"', nutrients: { energy: 650, protein: 25 } }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true } })
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-15', mealSlot: 'breakfast', custom: { name: '=HYPERLINK("x")', nutrients: { energy: 100 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await call(weigh, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-15', weightKg: 82.4 } })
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
    expect(r.headers.get('content-disposition')).toMatch(/opennutrition-diary-\d{4}-\d{2}-\d{2}\.csv/)
    const lines = (r.json as string).replace(/^﻿/, '').trim().split('\r\n')
    expect(lines[0]).toBe('date,meal,name,brand,amount,unit,grams_or_ml,estimated,energy_kcal,protein_g')
    expect(lines[1]).toBe('2026-10-14,lunch,"Pasta, ""al dente""",,1,serving,,true,650,25')
    expect(lines[2]).toMatch(/^2026-10-15,breakfast,"'=HYPERLINK\(""x""\)",/)
    expect(lines[2].endsWith(',100,')).toBe(true)
  })
  it('the JSON export includes check-ins, imports and passkeys (without keys)', async () => {
    const r = await call(exportMe, 'GET', '/api/v1/me/export', { cookie: alice.cookie })
    expect(r.json).toMatchObject({ checkIns: [], imports: [], passkeys: [] })
  })
  it('exports weigh-ins and rejects unknown kinds', async () => {
    const w = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=weights', { cookie: alice.cookie })
    expect((w.json as string).replace(/^﻿/, '')).toBe('date,weight_kg,source,note\r\n2026-10-15,82.4,manual,\r\n')
    const bad = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=passwords', { cookie: alice.cookie })
    expect(bad.status).toBe(400)
  })

  it('exports measurements and notes', async () => {
    await call(measure, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-10-15', kind: 'waist', value: 81 } })
    await call(putNote, 'PUT', '/x', { cookie: alice.cookie, params: { date: '2026-10-15' }, body: { text: 'Dinner out, "big" one' } })
    const m = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=measurements', { cookie: alice.cookie })
    expect((m.json as string).replace(/^\uFEFF/, '')).toBe('date,kind,value,unit\r\n2026-10-15,waist,81,cm\r\n')
    const n = await call(exportMe, 'GET', '/api/v1/me/export?format=csv&kind=notes', { cookie: alice.cookie })
    expect((n.json as string).replace(/^\uFEFF/, '')).toBe('date,note\r\n2026-10-15,"Dinner out, ""big"" one"\r\n')
  })
})
