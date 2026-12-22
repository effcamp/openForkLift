// "Recent" (#458): the foods logged or put in a recipe, by when that was.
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
const log = async (what: { foodId: string } | { recipeId: string }, amount = 100, unit = 'g', mealSlot = 'dinner') => {
  const r = await run(ola, 'diary.add', { date: D, mealSlot, ...what, amount, unit })
  expect(r.status).toBe(200)
}
const body = (name: string, ids: string[]) => ({ name, servings: 4, ingredients: ids.map((foodId) => ({ foodId, amount: 500, unit: 'g' })) })
const cook = async (name: string, ids: string[]) => ((await run(ola, 'recipes.create', body(name, ids))).json as { recipe: { id: string } }).recipe.id
const recent = async (who = ola) => (await run(who, 'foods.recent')).json as {
  items: { name: string; last: { amount: number; unit: string; mealSlot: string } | null; meals: Record<string, number> }[]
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
    await cook('Veggie noodles', [veg, noodles])
    const { items } = await recent()
    expect(items.map((f) => [f.name, f.last])).toEqual([
      ['Veggie mix', null],
      ['Noodles', null],
      ['Oats', { amount: 60, unit: 'g', mealSlot: 'dinner' }],
    ])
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

  it('keeps the recipe’s order, also for a food logged before', async () => {
    await log({ foodId: salt })
    await log({ foodId: noodles })
    await cook('Veggie noodles', [oats, veg, noodles, salt])
    expect(await names()).toEqual(['Oats', 'Veggie mix', 'Noodles', 'Salt'])
  })

  it('has foods only: a logged recipe is not in it, and leaves its ingredients where they were', async () => {
    const id = await cook('Veggie noodles', [veg])
    await log({ foodId: oats })
    await log({ recipeId: id }, 1, 'serving')
    expect(await names()).toEqual(['Oats', 'Veggie mix'])
  })

  it('counts the meals each was logged in lately, and none for what was only cooked with', async () => {
    await cook('Veggie noodles', [veg])
    for (const slot of ['breakfast', 'breakfast', 'snacks']) await log({ foodId: oats }, 60, 'g', slot)
    await log({ foodId: salt })
    await h.db.execute(sql`update nutrition.diary_entries set created_at = now() - interval '91 days' where food_id = ${salt}`)
    const { items } = await recent()
    expect(items.map((f) => [f.name, f.meals])).toEqual([['Oats', { breakfast: 2, snacks: 1 }], ['Veggie mix', {}], ['Salt', {}]])
    const often = (await run(ola, 'foods.frequent', { today: D })).json as { items: object[] }
    expect(often.items).toMatchObject([{ name: 'Oats', times: 3, meals: { breakfast: 2, snacks: 1 } }])
  })

  it('does not count an ingredient as eaten', async () => {
    const day = async () => (await run(ola, 'diary.day', { date: D })).json as object
    const before = await day()
    await cook('One', [veg])
    await cook('Two', [veg])
    expect(await day()).toEqual(before)
    expect((await run(ola, 'foods.frequent', { today: D })).json).toEqual({ items: [] })
  })

  it('lets no long recipe push out what was logged', async () => {
    const many = (await upsertFoods(h.db, Array.from({ length: 25 }, (_, i) => food(`m${i}`, `Spice ${i}`)))).map((i) => i.id)
    await log({ foodId: oats })
    await cook('Curry', many)
    const list = await names()
    expect(list).toHaveLength(21)
    expect(list.at(-1)).toBe('Oats')
  })

  it('says when a food was last used, whichever of the two that was', async () => {
    const many = (await upsertFoods(h.db, Array.from({ length: 21 }, (_, i) => food(`d${i}`, `Dish ${i}`)))).map((i) => i.id)
    await cook('Porridge', [oats])
    await cook('Veggie noodles', [veg])
    await log({ foodId: oats })
    for (const foodId of many) await log({ foodId })
    // oats are past the 20 logged last, and in the list as an ingredient
    expect((await names()).slice(-2)).toEqual(['Oats', 'Veggie mix'])
  })

  it('shows nobody else’s, and forgets a recipe that is deleted', async () => {
    const id = await cook('Veggie noodles', [veg])
    expect(await recent(await signUp('bo'))).toEqual({ items: [] })
    await run(ola, 'recipes.remove', { id })
    expect(await recent()).toEqual({ items: [] })
  })

  it('dates the ingredients there were by when their recipe was last saved', async () => {
    const id = await cook('Veggie noodles', [veg])
    await h.db.execute(sql`update recipes set updated_at = '2026-12-01T12:00:00Z' where id = ${id}`)
    await h.db.execute(sql`alter table nutrition.recipe_ingredients drop column created_at`)
    await runMigration(h.db, '0031_ingredient_added.sql')
    const rows = (await h.db.execute(sql`select extract(epoch from created_at)::int as at from nutrition.recipe_ingredients where recipe_id = ${id}`)) as unknown as { rows: { at: number }[] }
    expect(rows.rows).toEqual([{ at: Date.parse('2026-12-01T12:00:00Z') / 1000 }])
  })
})

describe('foods a search finds', () => {
  const found = async (q: string, who = ola) =>
    ((await run(who, 'foods.search', { q })).json as { items: { name: string; last: { amount: number; unit: string; mealSlot: string } | null }[] }).items

  it('carry the portion logged last, as Recent has it', async () => {
    await log({ foodId: oats }, 60)
    await log({ foodId: oats }, 85.5, 'g', 'breakfast')
    expect((await found('oats'))[0]).toMatchObject({ name: 'Oats', last: { amount: 85.5, unit: 'g', mealSlot: 'breakfast' } })
    expect((await recent()).items[0].last).toEqual((await found('oats'))[0].last)
  })

  it('have none when this person never logged them', async () => {
    await cook('Veggie noodles', [veg])
    expect((await found('veggie'))[0].last).toBeNull()
    await log({ foodId: oats }, 60)
    expect((await found('oats', await signUp('per')))[0].last).toBeNull()
  })
})
