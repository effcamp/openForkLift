import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { freshDb } from '../helpers'
import { foods, users } from '@/db/schema'

let h: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => {
  h = await freshDb()
})
afterAll(() => h.close())

describe('schema', () => {
  it('migrates and has pg_trgm', async () => {
    const r = await h.db.execute(sql`select similarity('protein bar', 'protien bar') as s`)
    const rows = (r as unknown as { rows?: { s: number }[] }).rows ?? (r as unknown as { s: number }[])
    expect(Number(rows[0].s)).toBeGreaterThan(0.3)
  })
  it('keeps measured zero and unknown apart in jsonb', async () => {
    const [f] = await h.db
      .insert(foods)
      .values({
        source: 'user',
        sourceId: 't1',
        name: 'Water',
        basisUnit: 'ml',
        nutrients: { energy: 0 },
        license: 'x',
        attribution: 'x',
        searchText: 'water'
      })
      .returning()
    expect(f.nutrients).toEqual({ energy: 0 })
    expect(f.nutrients.protein).toBeUndefined()
  })
  it('enforces unique emails', async () => {
    const v = {
      email: 'a@b.c',
      passwordHash: 'x',
      displayName: 'A',
      settings: { mealSlots: [], photoRetentionDays: 0, aiPhotoConsent: false, showMicronutrients: [] }
    }
    await h.db.insert(users).values(v)
    await expect(h.db.insert(users).values(v)).rejects.toThrow()
  })
})
