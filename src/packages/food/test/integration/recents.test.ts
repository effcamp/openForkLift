// "Recent" (#458): the foods logged or put in a recipe, and the recipes logged, by when that was.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { freshDb, run, runMigration, signUp, type Person } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let ola: Person
let oats: string, veg: string, noodles: string, salt: string
const D = '2026-12-21'

const food = (sourceId: string, name: string): NormalizedFood => ({
  source: 'usda', sourceId, name, brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null,
})
const log = async (what: { foodId: string } | { recipeId: string }, amount = 100, unit = 'g') => {
  const r = await run(ola, 'diary.add', { date: D, mealSlot: 'dinner', ...what, amount, unit })
  expect(r.status).toBe(200)
}
const body = (name: string, ids: string[]) => ({ name, servings: 4, ingredients: ids.map((foodId) => ({ foodId, amount: 500, unit: 'g' })) })
const cook = async (name: string, ids: string[]) => (await run(ola, 'recipes.create', body(name, ids))).json.recipe.id as string
const recent = async (who = ola) => (await run(who, 'foods.recent')).json as {
  items: { name: string; usedAt: number; last: { amount: number; unit: string; mealSlot: string } | null }[]
  recipes: { name: string; usedAt: number; nutrition: object }[]
}
const names = async () => (await recent()).items.map((f) => f.name)

beforeAll(async () => {
  h = await freshDb()
  ;[oats, veg, noodles, salt] = (await upsertFoods(h.db, [food('o', 'Oats'), food('v', 'Veggie mix'), food('n', 'Noodles'), food('s', 'Salt')])).map((i) => i.id)
})
beforeEach(async () => {
  ola = await signUp('ola')
})
afterAll(() => h.close())

describe('recent foods', () => {
  it('has a food that was only put in a recipe, without a portion logged', async () => {
    await log({ foodId: oats }, 60)
    const before = Date.now()
    await cook('Veggie noodles', [veg, noodles])
    const { items } = await recent()
    expect(items.map((f) => [f.name, f.last])).toEqual([
      ['Veggie mix', null],
      ['Noodles', null],
      ['Oats', { amount: 60, unit: 'g', mealSlot: 'dinner' }],
    ])
    expect(Math.abs(items[0].usedAt - before)).toBeLessThan(60_000)
  })

  it('keeps the portion eaten of a food that then goes into a recipe', async () => {
    await log({ foodId: veg }, 90)
    await log({ foodId: oats }, 60)
    await cook('Veggie noodles', [veg])
    expect((await recent()).items.map((f) => [f.name, f.last?.amount])).toEqual([['Veggie mix', 90], ['Oats', 60]])
  })

  it('counts the food added to a recipe, not the ones it had', async () => {
    const id = await cook('Veggie noodles', [veg, noodles])
    await log({ foodId: oats })
    await run(ola, 'recipes.update', { id, ...body('Noodles with veggies', [veg, noodles]) })
    expect(await names()).toEqual(['Oats', 'Veggie mix', 'Noodles'])
    await run(ola, 'recipes.update', { id, ...body('Noodles with veggies', [veg, noodles, salt]) })
    expect(await names()).toEqual(['Salt', 'Oats', 'Veggie mix', 'Noodles'])
  })

  it('has the recipe that was logged, and leaves its ingredients where they were', async () => {
    const id = await cook('Veggie noodles', [veg])
    expect((await recent()).recipes).toEqual([])
    await log({ foodId: oats })
    await log({ recipeId: id }, 1, 'serving')
    const r = await recent()
    expect(r.items.map((f) => f.name)).toEqual(['Oats', 'Veggie mix'])
    expect(r.recipes).toMatchObject([{ name: 'Veggie noodles', nutrition: { perServing: { energy: 125 } } }])
    expect(r.recipes[0].usedAt).toBeGreaterThan(r.items[0].usedAt)
  })

  it('does not count an ingredient as eaten', async () => {
    const day = async () => (await run(ola, 'diary.day', { date: D })).json
    const before = await day()
    await cook('One', [veg])
    await cook('Two', [veg])
    expect(await day()).toEqual(before)
    expect((await run(ola, 'foods.frequent', { today: D })).json.items).toEqual([])
  })

  it('lets no long recipe push out what was logged', async () => {
    const many = (await upsertFoods(h.db, Array.from({ length: 25 }, (_, i) => food(`m${i}`, `Spice ${i}`)))).map((i) => i.id)
    await log({ foodId: oats })
    await cook('Curry', many)
    const list = await names()
    expect(list).toHaveLength(21)
    expect(list.at(-1)).toBe('Oats')
  })

  it('shows nobody else’s, and forgets a recipe that is deleted', async () => {
    const id = await cook('Veggie noodles', [veg])
    await log({ recipeId: id }, 1, 'serving')
    expect(await recent(await signUp('bo'))).toEqual({ items: [], recipes: [] })
    await run(ola, 'recipes.remove', { id })
    expect(await recent()).toEqual({ items: [], recipes: [] })
  })

  it('dates the ingredients there were by when their recipe was last saved', async () => {
    const id = await cook('Veggie noodles', [veg])
    await h.db.execute(sql`update recipes set updated_at = '2026-12-01T12:00:00Z' where id = ${id}`)
    await h.db.execute(sql`alter table nutrition.recipe_ingredients drop column created_at`)
    await runMigration(h.db, '0031_ingredient_added.sql')
    expect((await recent()).items[0].usedAt).toBe(Date.parse('2026-12-01T12:00:00Z'))
  })
})
