// Logging several things into one meal (ops 'diary.logMeal', what a token's log_food runs): all of it
// or nothing, and a dry run that answers the same rows and leaves none behind.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb, signUp } from '../helpers'
import { diaryEntries, users } from '@/db/schema'
import { logMeal } from '@/modules/diary/service'
import type { User } from '@/server/session'

let h: Awaited<ReturnType<typeof freshDb>>
let user: User
beforeAll(async () => {
  h = await freshDb()
  await signUp('alice')
  ;[user] = await h.db.select().from(users).limit(1)
})
afterAll(() => h.close())

const quick = (name: string, energy: number) => ({ custom: { name, nutrients: { energy } }, amount: 1, unit: 'serving', estimated: false })
const meal = (items: ReturnType<typeof quick>[], dryRun = false) => ({ date: '2026-10-01', mealSlot: 'lunch', items, dryRun })
const saved = () => h.db.select().from(diaryEntries).where(eq(diaryEntries.userId, user.id))

describe('logMeal', () => {
  it('a dry run answers the rows and keeps none', async () => {
    const { rows } = await logMeal(h.db, user, meal([quick('Soup', 200), quick('Bread', 120)], true))
    expect(rows.map((r) => [r.name, r.nutrients.energy, r.position])).toEqual([['Soup', 200, 0], ['Bread', 120, 1]])
    expect(await saved()).toEqual([])
  })

  it('one that cannot be logged takes the others back, and is named', async () => {
    const missing = { foodId: '00000000-0000-4000-8000-000000000000', amount: 1, unit: 'g', estimated: false }
    await expect(logMeal(h.db, user, { ...meal([]), items: [quick('Soup', 200), missing] })).rejects.toThrow(/^Item 2: .*not found/)
    expect(await saved()).toEqual([])
  })

  it('a save keeps them in order', async () => {
    await logMeal(h.db, user, meal([quick('Soup', 200), quick('Bread', 120)]))
    expect((await saved()).map((r) => [r.name, r.position])).toEqual([['Soup', 0], ['Bread', 1]])
  })

  it('a save agreed on other numbers is refused', async () => {
    const before = (await saved()).length
    const { digest } = await logMeal(h.db, user, meal([quick('Pie', 400)], true))
    await expect(logMeal(h.db, user, { ...meal([quick('Pie', 410)]), digest })).rejects.toMatchObject({ status: 409, code: 'changed' })
    expect((await saved()).length).toBe(before)
    await logMeal(h.db, user, { ...meal([quick('Pie', 400)]), digest })
    expect((await saved()).length).toBe(before + 1)
  })
})
