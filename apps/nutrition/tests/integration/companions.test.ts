import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let tim: Awaited<ReturnType<typeof signUp>>
let ids: Record<string, string>
const TODAY = '2026-10-17'
const day = (n: number) => new Date(Date.parse(TODAY + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
beforeAll(async () => {
  h = await freshDb()
  tim = await signUp('tim')
  const base = { source: 'csv', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'x', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  const rows = await upsertFoods(h.db, ['toast', 'butter', 'jam', 'coffee', 'egg'].map((n) => ({ ...base, sourceId: n, name: n[0].toUpperCase() + n.slice(1), nutrients: { energy: 100 } })) as NormalizedFood[])
  ids = Object.fromEntries(rows.map((r) => [r.sourceId, r.id]))
  const log = (date: string, food: string, amount: number) => run(tim, 'diary.add', { date, mealSlot: 'breakfast', foodId: ids[food], amount, unit: 'g' })
  for (let d = -6; d <= -1; d++) {
    await log(day(d), 'toast', 60)
    await log(day(d), 'butter', d === -1 ? 12 : 10) // the latest amount wins
    if (d % 3 === 0) await log(day(d), 'jam', 20) // only twice: not a habit
  }
  await log(day(-2), 'egg', 50)
  await log(TODAY, 'toast', 60)
})
afterAll(() => h.close())

describe('usually with', () => {
  it('offers what keeps coming with a food, with your latest amount, and nothing that is only sometimes there', async () => {
    const r = await run(tim, 'diary.companions', { date: TODAY })
    expect(r.status).toBe(200)
    expect(r.json.meals.breakfast).toEqual([{ foodId: ids.butter, name: 'Butter', amount: 12, unit: 'g', energy: 12, with: 'Toast' }])
  })
  it('stops offering it once it is in the meal', async () => {
    await run(tim, 'diary.add', { date: TODAY, mealSlot: 'breakfast', foodId: ids.butter, amount: 10, unit: 'g' })
    expect((await run(tim, 'diary.companions', { date: TODAY })).json.meals).toEqual({})
  })
})
