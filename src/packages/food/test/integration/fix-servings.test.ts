// Products stored before a serving kept its label's unit (#575) are put right once, and nothing that was
// made with one of them stops working or changes its numbers by itself.
import type { FoodOp } from '@forklift/contract/food/ops'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diaryEntries, foods, importRuns, recipeIngredients, savedMeals } from '@/db/schema'
import { fixServings } from '@/jobs/import/fix-servings'
import { upsertFoods } from '@/modules/foods/service'
import { normalizeOffProduct } from '@/modules/sources/off'
import type { NormalizedFood } from '@/modules/sources/types'
import { ask as askAs, freshDb, run, signUp } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let ann: Awaited<ReturnType<typeof signUp>>
const D = '2026-12-01'
const TODAY = '2026-12-02'

/** As Open Food Facts has it today. */
const read = (code: string, name: string, serving: string, quantity: number, n: number[], pack = 'g'): NormalizedFood => {
  const f = normalizeOffProduct({
    code, product_name: name, quantity: `400 ${pack}`, product_quantity: 400, product_quantity_unit: pack, serving_size: serving, serving_quantity: quantity, last_modified_t: 1,
    nutriments: { 'energy-kcal_100g': n[0], proteins_100g: n[1], fat_100g: n[2], carbohydrates_100g: n[3] },
  })
  if (!f) throw new Error(`${name} is no product`)
  return f
}
/** As it was stored before: everything in the pack's unit. */
const asStored = (f: NormalizedFood): NormalizedFood => {
  const unit = f.packageUnit ?? 'g'
  return { ...f, basisUnit: unit, servings: f.servings.map((s) => ({ ...s, unit })), defaultServingId: 'serving', density: null }
}
const perServing = [800 / 3, 20 / 3, 20, 50 / 3] // 80 kcal in 30 ml
const now = {
  hummus: read('4006381333931', 'Hummus', '2 tbsp (30 ml)', 30, perServing),
  usedHummus: read('5449000000996', 'Hummus, used', '2 tbsp (30 ml)', 30, perServing),
  beans: read('3017620422003', 'Beans', '1/2 cup (125 ml)', 125, [90, 5, 1, 16]),
  rice: read('96385074', 'Rice', '1/2 cup (125 ml) (90 g)', 125, [356, 8, 1, 78]),
  bar: read('7613035010468', 'Bar', '1 bar (40 g)', 40, [400, 10, 10, 60]),
}
type Name = keyof typeof now
const ids = {} as Record<Name, string>
const ask = <K extends FoodOp>(op: K, input: object = {}) => askAs(ann, op, input)
const stored = async (name: Name) => (await h.db.select().from(foods).where(eq(foods.id, ids[name])))[0]
const add = (name: Name, amount: number, unit: string) => ask('diary.add', { date: D, mealSlot: 'lunch', foodId: ids[name], amount, unit })

let changed: number | null
let recipeId: string
let riceId: string
let mealId: string
let scoop: string
let before: { entries: unknown; ingredients: unknown; meals: unknown }
const kept = async () => ({ entries: await h.db.select().from(diaryEntries), ingredients: await h.db.select().from(recipeIngredients), meals: await h.db.select().from(savedMeals) })

beforeAll(async () => {
  h = await freshDb()
  ann = await signUp('ann')
  // one by one, for their ids: the answer of an insert has no order to go by
  for (const name of Object.keys(now) as Name[]) ids[name] = (await upsertFoods(h.db, [asStored(now[name])]))[0].id
  scoop = (await ask('servings.add', { foodId: ids.usedHummus, label: 'my scoop', quantity: 32, unit: 'g' })).serving.id
  const entries = [await add('usedHummus', 60, 'g'), await add('beans', 1, 'serving:serving')]
  mealId = (await ask('savedMeals.create', { name: 'Usual', entryIds: entries.map((e) => e.entry.id) })).meal.id
  const ingredients = [{ foodId: ids.usedHummus, amount: 100, unit: 'g' }, { foodId: ids.beans, amount: 2, unit: 'serving:serving' }]
  recipeId = (await ask('recipes.create', { name: 'Bowl', servings: 1, ingredients })).recipe.id
  riceId = (await ask('recipes.create', { name: 'Rice', servings: 1, ingredients: [{ foodId: ids.rice, amount: 1, unit: 'serving:serving' }] })).recipe.id
  await ask('favourites.set', { foodId: ids.usedHummus, on: true })
  await ask('favourites.set', { foodId: ids.beans, on: true })
  before = await kept()
  changed = await fixServings(h.db, 2)
})
afterAll(() => h.close())

describe('the stored products', () => {
  it('are what a new import would make of them', async () => {
    for (const name of ['hummus', 'beans', 'rice', 'bar'] as const) {
      const { basisUnit, servings, defaultServingId, density } = now[name]
      expect(await stored(name), name).toMatchObject({ basisUnit, servings, defaultServingId, density })
    }
    expect(await stored('hummus')).toMatchObject({ basisUnit: 'ml', servings: [{ unit: 'ml' }] })
    expect(await stored('rice')).toMatchObject({ basisUnit: 'g', density: 0.72 })
  })
  it('are read again by the next import when they changed, and only then', async () => {
    expect((await stored('beans')).sourceUpdatedAt).toBeNull()
    expect((await stored('bar')).sourceUpdatedAt).not.toBeNull()
  })
  it('are done once', async () => {
    expect(changed).toBe(3)
    expect(await fixServings(h.db)).toBeNull()
    const runs = await h.db.select().from(importRuns)
    expect(runs).toMatchObject([{ status: 'done', stats: { read: 5, written: 3, kept: 1 } }])
  })
})

describe('what was made with one', () => {
  it('is not touched', async () => expect(await kept()).toEqual(before))

  it('a food in use is measured as before, also after the next import', async () => {
    const was = { basisUnit: 'g', servings: [{ quantity: 30, unit: 'g' }], defaultServingId: 'serving' }
    expect(await stored('usedHummus')).toMatchObject(was)
    await upsertFoods(h.db, [now.usedHummus, now.hummus])
    expect(await stored('usedHummus')).toMatchObject(was)
    expect(await stored('hummus')).toMatchObject({ basisUnit: 'ml' })
    // its own scoop and grams go on working
    expect((await add('usedHummus', 1, `serving:${scoop}`)).entry.nutrients.energy).toBeCloseTo(85.33, 1)
    expect((await add('usedHummus', 60, 'g')).entry.nutrients.energy).toBeCloseTo(160)
  })

  it('a recipe opens, is renamed and is logged with the numbers it had', async () => {
    const { recipe } = await ask('recipes.get', { id: recipeId })
    const kcal = (100 * 800) / 300 + 2 * 112.5
    expect(recipe.nutrition.total.energy).toBeCloseTo(kcal)
    const ingredients = recipe.ingredients.map(({ foodId, amount, unit }) => ({ foodId, amount, unit }))
    const saved = await ask('recipes.update', { id: recipeId, name: 'Big bowl', servings: 1, ingredients })
    expect(saved.recipe).toMatchObject({ name: 'Big bowl', nutrition: { total: { energy: expect.closeTo(kcal) as number } } })
    expect((await ask('diary.add', { date: D, mealSlot: 'dinner', recipeId, amount: 1, unit: 'serving' })).entry.nutrients.energy).toBeCloseTo(kcal)
  })

  it('one with a cup of something whose label says both, too', async () => {
    // "1/2 cup (125 ml) (90 g)" was taken as 125 g
    const ingredients = [{ foodId: ids.rice, amount: 1, unit: 'serving:serving' }]
    expect((await ask('recipes.update', { id: riceId, name: 'Rice again', servings: 1, ingredients })).recipe.nutrition.total.energy).toBeCloseTo(445)
    // in a new one it is what it weighs
    expect((await ask('recipes.create', { name: 'New rice', servings: 1, ingredients })).recipe.nutrition.total.energy).toBeCloseTo(320.4)
  })

  it('a saved meal opens, is changed and is logged with the numbers it had', async () => {
    const [meal] = (await ask('savedMeals.list')).items
    expect(meal?.totals.totals.energy).toBeCloseTo(160 + 112.5)
    await ask('savedMeals.update', { id: mealId, name: 'Usual lunch', items: meal?.items.map((i, at) => ({ at, amount: i.amount, unit: i.unit })) })
    const { entries } = await ask('savedMeals.log', { id: mealId, date: TODAY, mealSlot: 'lunch' })
    expect(entries.map((e) => Math.round(e.nutrients.energy ?? 0))).toEqual([160, 113])
  })

  it('a portion that can’t be worked out any more is not offered again', async () => {
    const lists = [(await ask('foods.recent')).items, (await ask('foods.frequent', { today: TODAY })).items, (await ask('foods.search', { q: 'Beans' })).items]
    const last = lists.map((items) => [ids.beans, ids.usedHummus].map((id) => items.find((f) => f.id === id)?.last))
    const grams = expect.objectContaining({ amount: 60, unit: 'g' }) as object
    // "1/2 cup" of beans: nobody said what that weighs
    expect(last).toEqual([[null, grams], [null, grams], [null, undefined]])
    // grams of it always work, and the cup once it is said
    expect((await add('beans', 100, 'g')).entry.nutrients.energy).toBeCloseTo(90)
    expect((await run(ann, 'diary.add', { date: D, mealSlot: 'lunch', foodId: ids.beans, amount: 1, unit: 'serving:serving' })).status).toBe(422)
    await ask('volumeWeights.set', { foodId: ids.beans, amount: 125, unit: 'ml', grams: 87.5 })
    expect((await add('beans', 1, 'serving:serving')).entry.nutrients.energy).toBeCloseTo(78.75)
    expect((await ask('foods.recent')).items[0]).toMatchObject({ id: ids.beans, last: { amount: 1, unit: 'serving:serving' } })
  })
})

describe('a product whose values are per serving now, or no longer', () => {
  const bar = read('7622210449283', 'Protein bar', '1 bar (40 g)', 40, [500, 20, 20, 50])
  const only: NormalizedFood = { ...bar, basisUnit: 'serving', nutrients: { energy: 200 }, servings: [{ id: 'serving', label: '1 bar', quantity: 1, unit: 'serving' }] }
  it.each([['gets', only, bar], ['loses', bar, only]])('%s its values per 100 g with the units that go with them, also in use', async (_, was, is) => {
    const [{ id }] = await upsertFoods(h.db, [was])
    const log = async () => (await ask('diary.add', { date: D, mealSlot: 'lunch', foodId: id, amount: 1, unit: 'serving:serving' })).entry.nutrients.energy
    expect(await log()).toBeCloseTo(200)
    await upsertFoods(h.db, [is])
    expect(await log()).toBeCloseTo(200)
  })
})

it('one that broke off goes on with the old products only', async () => {
  // read by now with all that Open Food Facts says: these values were typed per 100 ml, which a stored food does not know
  const cream: NormalizedFood = { ...read('5000159407236', 'Cream', '1/2 cup (125 ml)', 125, [90, 5, 1, 16]), basisUnit: 'ml', defaultServingId: 'serving' }
  const [{ id }] = await upsertFoods(h.db, [cream])
  await h.db.update(importRuns).set({ status: 'failed' })
  await fixServings(h.db)
  expect((await h.db.select().from(foods).where(eq(foods.id, id)))[0]).toMatchObject({ basisUnit: 'ml', defaultServingId: 'serving' })
})
