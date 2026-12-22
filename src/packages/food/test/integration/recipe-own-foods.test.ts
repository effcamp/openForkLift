// A recipe and the foods of your own in it: a corrected food gives the recipe its new numbers, a deleted
// one leaves it the numbers it had, and what was logged stays as it was logged.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { exported, freshDb, run, signUp } from '../helpers'
import { foods, recipeIngredients } from '@/db/schema'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
})
afterAll(() => h.close())

interface Ingredient { foodId: string | null; name: string; amount: number; unit: string; snapshot: { foodId: string | null; nutrients: { energy: number } } }
interface Recipe { id: string; name: string; ingredients: Ingredient[]; nutrition: { total: { energy: number }; perServing: { energy: number } } }

interface Entry { id: string; nutrients: { energy: number } }

const bar = (energy: number, over: Record<string, unknown> = {}) => ({ name: 'Oat bar', basisUnit: 'g', nutrients: { energy }, servings: [{ label: 'bar', quantity: 40, unit: 'g' }], ...over })
/** One operation of alice's that has to work. */
const ask = async <T>(op: Parameters<typeof run>[1], input: object = {}): Promise<T> => {
  const r = await run(alice, op, input)
  expect(r.status, op).toBe(200)
  return r.json as T
}
const created = async (energy: number) => (await ask<{ food: { id: string } }>('foods.create', bar(energy))).food.id
const correct = (id: string, body: object) => ask('foods.update', { id, ...body })
const cook = async (ingredients: object[], servings = 1) => (await ask<{ recipe: Recipe }>('recipes.create', { name: 'Bake', servings, ingredients })).recipe
const save = async (id: string, name: string, ingredients: object[]) => (await ask<{ recipe: Recipe }>('recipes.update', { id, name, servings: 1, ingredients })).recipe
const read = async (id: string) => (await ask<{ recipe: Recipe }>('recipes.get', { id })).recipe
const listed = async (id: string) => (await ask<{ items: Recipe[] }>('recipes.list')).items.find((r) => r.id === id)
const log = async (recipeId: string, date: string) => (await ask<{ entry: Entry }>('diary.add', { date, mealSlot: 'dinner', recipeId, amount: 1, unit: 'serving:portion', sourceKind: 'recipe' })).entry
const remake = async (id: string, ingredients: object[]) => (await ask<{ entry: Entry }>('diary.update', { id, recipe: { servings: 1, ingredients } })).entry.nutrients.energy
const rowsOf = (id: string) => h.db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, id)).orderBy(recipeIngredients.position)
/** What the app sends for an ingredient as it is: the food it was, also once that is deleted. */
const asSent = (r: Recipe) => r.ingredients.map((i) => ({ foodId: i.foodId ?? i.snapshot.foodId, amount: i.amount, unit: i.unit }))

it('takes the numbers of a corrected food by itself, and leaves what was logged', async () => {
  const id = await created(150)
  const { id: recipeId } = await cook([{ foodId: id, amount: 200, unit: 'g' }, { foodId: id, amount: 1, unit: 'serving:s1' }], 2)
  const day = '2026-12-01'
  expect((await log(recipeId, day)).nutrients.energy).toBeCloseTo(180)

  await correct(id, bar(120, { name: 'Oat bar, plain', servings: [{ label: 'bar', quantity: 50, unit: 'g' }] }))
  for (const r of [await read(recipeId), await listed(recipeId)]) {
    expect(r?.nutrition.total.energy).toBeCloseTo(300)
    expect(r?.ingredients[0]?.name).toBe('Oat bar, plain')
  }
  const { totals } = await ask<{ totals: { food: { totals: { energy: number } } } }>('diary.day', { date: day })
  expect(totals.food.totals.energy).toBeCloseTo(180)
  expect((await log(recipeId, day)).nutrients.energy).toBeCloseTo(150)
  const file = JSON.parse((await exported(alice)).text) as { recipes: Recipe[] }
  expect(file.recipes.find((r) => r.id === recipeId)?.ingredients[0]?.snapshot.nutrients.energy).toBe(120)
})

it('puts a recipe right whose food was corrected before', async () => {
  const id = await created(150)
  const { id: recipeId } = await cook([{ foodId: id, amount: 200, unit: 'g' }])
  await h.db.update(foods).set({ nutrients: { energy: 120 } }).where(eq(foods.id, id))
  expect((await read(recipeId)).nutrition.total.energy).toBeCloseTo(240)
})

it('goes on by weight when the portion it was in is gone, and stays as it was when nothing fits', async () => {
  const id = await created(150)
  const { id: recipeId } = await cook([{ foodId: id, amount: 2, unit: 'serving:s1' }])
  await correct(id, bar(120, { servings: [] }))
  const r = await read(recipeId)
  expect(r).toMatchObject({ ingredients: [{ amount: 80, unit: 'g' }] })
  expect(r.nutrition.total.energy).toBeCloseTo(96)

  const drink = await created(50)
  const { id: other } = await cook([{ foodId: drink, amount: 100, unit: 'g' }])
  await correct(drink, bar(40, { basisUnit: 'ml', servings: [] }))
  const as = await read(other)
  expect(as.nutrition.total.energy).toBeCloseTo(50)
  // and it can still be saved and copied
  expect((await save(other, 'Shake', asSent(as))).nutrition.total.energy).toBeCloseTo(50)
  expect((await cook(asSent(as))).nutrition.total.energy).toBeCloseTo(50)
  // an amount that never fitted is refused as before
  expect((await run(alice, 'recipes.create', { name: 'Shake', servings: 1, ingredients: [{ foodId: drink, amount: 1, unit: 'serving:s9' }] })).status).toBe(422)
})

it('goes on by weight when the food has another portion now, not when only its name was corrected', async () => {
  const id = await created(150)
  const { id: recipeId } = await cook([{ foodId: id, amount: 3, unit: 'serving:s1' }])
  await correct(id, bar(150, { servings: [{ label: 'oat bar', quantity: 40, unit: 'g' }] }))
  expect(await read(recipeId)).toMatchObject({ ingredients: [{ amount: 3, unit: 'serving:s1' }] })
  await correct(id, bar(150, { servings: [{ label: '2 bars', quantity: 80, unit: 'g' }] }))
  const r = await read(recipeId)
  expect(r).toMatchObject({ ingredients: [{ amount: 120, unit: 'g' }] })
  expect(r.nutrition.total.energy).toBeCloseTo(180)
})

it('keeps an ingredient whose food was deleted, with the numbers it had last', async () => {
  const [gone, kept] = [await created(150), await created(100)]
  const { id: recipeId } = await cook([{ foodId: gone, amount: 200, unit: 'g' }, { foodId: kept, amount: 100, unit: 'g' }])
  await correct(gone, bar(120))
  await ask('foods.remove', { id: gone })

  const before = await read(recipeId)
  expect(before.nutrition.total.energy).toBeCloseTo(340)
  const [since] = await rowsOf(recipeId)
  for (const name of ['Bake, again', 'Bake, once more']) {
    const r = await save(recipeId, name, asSent(before))
    expect(r).toMatchObject({ name, ingredients: [{ foodId: null, name: 'Oat bar', amount: 200 }, { foodId: kept }] })
    expect(r.nutrition.total.energy).toBeCloseTo(340)
  }
  const [after] = await rowsOf(recipeId)
  expect(after?.createdAt).toEqual(since?.createdAt)

  // another amount of it, and a copy of the recipe
  const [first, second = {}] = asSent(before)
  expect((await save(recipeId, 'Bake', [{ ...first, amount: 100 }, second])).nutrition.total.energy).toBeCloseTo(220)
  expect((await cook(asSent(before))).nutrition.total.energy).toBeCloseTo(340)
})

it('keeps it in one logged portion too, also when only that one had it', async () => {
  const [gone, kept] = [await created(150), await created(100)]
  const { id: recipeId } = await cook([{ foodId: kept, amount: 100, unit: 'g' }])
  const { id } = await log(recipeId, '2026-12-02')
  const both = [kept, gone].map((foodId) => ({ foodId, amount: 100, unit: 'g' }))
  expect(await remake(id, both)).toBeCloseTo(250)
  await ask('foods.remove', { id: gone })
  expect(await remake(id, both)).toBeCloseTo(250)
  // and "change the recipe too"
  expect((await save(recipeId, 'Bake', both)).nutrition.total.energy).toBeCloseTo(250)
})

it('does not take a food nobody had, or one only somebody else had', async () => {
  const bob = await signUp('bob')
  const id = await created(150)
  await cook([{ foodId: id, amount: 200, unit: 'g' }])
  await run(alice, 'foods.remove', { id })
  expect((await run(bob, 'recipes.create', { name: 'Bake', servings: 1, ingredients: [{ foodId: id, amount: 1, unit: 'g' }] })).status).toBe(404)
  const never = '00000000-0000-4000-8000-000000000001'
  expect((await run(alice, 'recipes.create', { name: 'Bake', servings: 1, ingredients: [{ foodId: never, amount: 1, unit: 'g' }] })).status).toBe(404)
})
