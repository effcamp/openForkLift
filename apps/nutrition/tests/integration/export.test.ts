import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { exported, freshDb, run, signUp } from '../helpers'
import { csvCell } from '@/modules/account/csv'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  resetRateLimits()
  await run(alice, 'diary.add', { date: '2026-10-14', mealSlot: 'lunch', custom: { name: 'Pasta, "al dente"', nutrients: { energy: 650, protein: 25 } }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true })
  await run(alice, 'diary.add', { date: '2026-10-15', mealSlot: 'breakfast', custom: { name: '=HYPERLINK("x")', nutrients: { energy: 100 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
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
    const r = await exported(alice, { format: 'csv', kind: 'diary' })
    expect(r.type).toContain('text/csv')
    expect(r.name).toMatch(/forklift-food-diary-\d{4}-\d{2}-\d{2}\.csv/)
    const lines = r.text.replace(/^﻿/, '').trim().split('\r\n')
    expect(lines[0]).toBe('date,meal,name,brand,amount,unit,grams_or_ml,estimated,energy_kcal,protein_g')
    expect(lines[1]).toBe('2026-10-14,lunch,"Pasta, ""al dente""",,1,serving,,true,650,25')
    expect(lines[2]).toMatch(/^2026-10-15,breakfast,"'=HYPERLINK\(""x""\)",/)
    expect(lines[2].endsWith(',100,')).toBe(true)
  })
  it('the JSON export includes check-ins and imports, and no passkeys', async () => {
    const r = await exported(alice)
    const all: unknown = JSON.parse(r.text)
    expect(all).toMatchObject({ checkIns: [], imports: [] })
    expect(all).not.toHaveProperty('passkeys')
    expect(all).not.toHaveProperty('bodyWeights')
    expect(r.name).toMatch(/forklift-food-\d{4}-\d{2}-\d{2}\.json/)
  })
  it('exports the supplements taken, and nothing that is the gym\'s (weigh-ins, measurements, notes)', async () => {
    const i = await exported(alice, { format: 'csv', kind: 'intakes' })
    expect(i.name).toMatch(/forklift-food-intakes-\d{4}-\d{2}-\d{2}\.csv/)
    expect(i.text.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe('date,taken_at,supplement,servings,scheduled_time')
    for (const kind of ['weights', 'measurements', 'notes', 'passwords']) {
      await expect(exported(alice, { format: 'csv', kind }), kind).rejects.toMatchObject({ status: 400, code: 'bad_kind' })
    }
  })
})
