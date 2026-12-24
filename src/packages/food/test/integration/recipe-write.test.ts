// A recipe written by a token (ops 'recipes.write'): shown first, saved only as it was shown, and only out of
// what is this person's or everybody's.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb, run, signUp, userOf } from '../helpers'
import { foods, recipes } from '@/db/schema'
import { runOp } from '@/ops'
import type { DiaryEntry, Food, MyServing, Recipe, WrittenRecipe } from '@forklift/contract/food/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let oats: string
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  oats = await food(alice, 'Rolled oats', 400)
})
afterAll(() => h.close())

const added = async (who: typeof alice, input: object) => ((await run(who, 'foods.create', input)).json as { food: Food }).food
const food = async (who: typeof alice, name: string, energy: number) =>
  added(who, { name, basisUnit: 'g', nutrients: { energy }, servings: [{ label: 'scoop', quantity: 30, unit: 'g' }] }).then((f) => f.id)
/** This person's own version of a food of the catalogue ("Correct it"). */
const version = async (who: typeof alice, name: string) => {
  const [f] = await h.db.insert(foods).values({ source: 'usda', sourceId: name, name: 'Catalogue food', basisUnit: 'g', nutrients: { energy: 350 }, license: 'CC0-1.0', attribution: 'USDA', searchText: 'catalogue food' }).returning()
  return added(who, { name, basisUnit: 'g', nutrients: { energy: 300 }, servings: [], copyOf: f.id })
}
interface Answer { status: number; json: WrittenRecipe & { error?: { code: string; message: string } } }
const write = (input: object, who = alice): Promise<Answer> => run(who, 'recipes.write', input)
const shown = async (input: object) => {
  const r = await write({ ...input, dryRun: true })
  expect(r.status).toBe(200)
  return r.json
}
/** Shown, then saved. */
const saved = async (input: object) => {
  const r = await write({ ...input, digest: (await shown(input)).digest })
  expect(r.status).toBe(200)
  if (!r.json.recipe) throw new Error('no recipe')
  return r.json.recipe
}
const mine = async (who = alice) => ((await run(who, 'recipes.list')).json as { items: Recipe[] }).items
const bowl = (over: object = {}) => ({ name: 'Bowl', servings: 2, ingredients: [{ foodId: oats, amount: 100, unit: 'g' }], ...over })

it('a dry run answers the recipe and keeps none; the save is that one', async () => {
  const before = (await mine()).length
  const r = await shown(bowl())
  expect(r).toMatchObject({ before: null, recipe: { name: 'Bowl', nutrition: { perServing: { energy: 200 } } }, lines: [{ text: null, amount: 100, unit: 'g', nutrients: { energy: 400 }, problem: null }] })
  expect(await mine()).toHaveLength(before)
  expect((await write(bowl())).status).toBe(400)
  expect((await write(bowl({ digest: 'made up' }))).json.error).toMatchObject({ code: 'changed' })
  expect(await mine()).toHaveLength(before)
  await write(bowl({ digest: r.digest }))
  expect(await mine()).toHaveLength(before + 1)
})

it('a text and an amount beside it are refused, not half read', async () => {
  expect((await write(bowl({ ingredients: [{ text: '100 g rolled oats', amount: 5, unit: 'g' }], dryRun: true }))).status).toBe(400)
})

it('a key saves once', async () => {
  const input = bowl({ name: 'Once' })
  const { digest } = await shown(input)
  const user = await userOf(alice)
  const go = async () => ((await runOp({ db: h.db, user }, 'recipes.write', { ...input, dryRun: false, digest, key: 'k1' } as never)) as WrittenRecipe).recipe?.id
  expect(await go()).toBe(await go())
  expect((await mine()).filter((r) => r.name === 'Once')).toHaveLength(1)
})

it('names each line without a food or an amount, and saves none of it', async () => {
  const before = (await mine()).length
  const input = bowl({ ingredients: [{ text: '80 g rolled oats' }, { text: 'unicorn dust' }, { text: 'rolled oats to taste' }, { foodId: oats, amount: 1, unit: 'cup' }] })
  const r = await shown(input)
  expect(r.lines.map((l) => [l.food?.name ?? null, l.amount])).toEqual([['Rolled oats', 80], [null, null], ['Rolled oats', null], ['Rolled oats', null]])
  expect(r.lines.map((l) => l.problem)).toEqual([null, expect.stringMatching(/no food/), expect.stringMatching(/no amount/), expect.stringMatching(/^1 cup: /)])
  // the numbers so far are of what has a place
  expect(r.recipe?.nutrition.total.energy).toBeCloseTo(320)
  expect(r.digest).toBeNull()
  const refused = await write({ ...input, digest: 'any' })
  expect(refused).toMatchObject({ status: 422, json: { error: { code: 'unplaced' } } })
  expect(refused.json.error?.message).toMatch(/ingredient 2 \(unicorn dust\).*ingredient 3.*ingredient 4/)
  expect(await shown(bowl({ ingredients: [{ text: 'unicorn dust' }] }))).toMatchObject({ recipe: null, digest: null })
  expect(await mine()).toHaveLength(before)
})

it('a portion of one’s own goes in by its weight', async () => {
  const { serving } = (await run(alice, 'servings.add', { foodId: oats, label: 'my bowl', quantity: 45, unit: 'g' })).json as { serving: MyServing }
  const r = await saved(bowl({ ingredients: [{ foodId: oats, amount: 2, unit: `serving:${serving.id}` }] }))
  expect(r.ingredients).toMatchObject([{ amount: 90, unit: 'g' }])
  // more than the app would let anybody save again
  const heap = await shown(bowl({ ingredients: [{ foodId: oats, amount: 90000, unit: `serving:${serving.id}` }] }))
  expect(heap).toMatchObject({ digest: null, lines: [{ problem: '4050000 g is more than a recipe takes' }] })
  // taken away after the preview: nothing goes in unseen
  const one = bowl({ ingredients: [{ foodId: oats, amount: 1, unit: `serving:${serving.id}` }] })
  const { digest } = await shown(one)
  await run(alice, 'servings.remove', { id: serving.id })
  const before = (await mine()).length
  expect((await write({ ...one, digest })).status).toBe(422)
  expect(await mine()).toHaveLength(before)
})

it('a food goes for the version of one’s own that stands in for it', async () => {
  const corrected = await version(alice, 'Oats, corrected')
  const r = await saved(bowl({ ingredients: [{ foodId: corrected.copyOf, amount: 100, unit: 'g' }] }))
  expect(r.ingredients).toMatchObject([{ foodId: corrected.id, name: 'Oats, corrected' }])
  // deleted: the original goes in again, also when only the name changes, and `before` shows the difference
  await run(alice, 'foods.remove', { id: corrected.id })
  const next = await shown({ id: r.id, name: 'Bowl again' })
  expect([next.before?.nutrition.perServing.energy, next.recipe?.nutrition.perServing.energy]).toEqual([150, 175])
})

it('changes what is given, keeps the rest and what was logged', async () => {
  const { recipe } = (await run(alice, 'recipes.create', { ...bowl({ name: 'Porridge' }), cookedWeightG: 500, notes: 'https://recipes.example.com/porridge' })).json as { recipe: Recipe }
  const date = '2026-12-02'
  await run(alice, 'diary.add', { date, mealSlot: 'breakfast', recipeId: recipe.id, amount: 1, unit: 'serving', sourceKind: 'recipe' })
  const r = await shown({ id: recipe.id, servings: 4 })
  expect(r.before).toMatchObject({ servings: 2, nutrition: { perServing: { energy: 200 } } })
  const after = await saved({ id: recipe.id, servings: 4 })
  expect(after).toMatchObject({ id: recipe.id, name: 'Porridge', servings: 4, cookedWeightG: 500, notes: 'https://recipes.example.com/porridge', nutrition: { perServing: { energy: 100 } } })
  expect(await saved({ id: recipe.id, cookedWeightG: null })).toMatchObject({ cookedWeightG: null, servings: 4 })
  const day = (await run(alice, 'diary.day', { date })).json as { meals: { entries: DiaryEntry[] }[] }
  expect(day.meals.flatMap((m) => m.entries).map((e) => e.nutrients.energy)).toEqual([200])
})

it('refuses a save when the recipe or a food in it changed since', async () => {
  const id = await food(alice, 'Skyr', 60)
  const input = bowl({ name: 'Skyr pot', ingredients: [{ foodId: id, amount: 100, unit: 'g' }] })
  const old = await shown(input)
  await run(alice, 'foods.update', { id, name: 'Skyr', basisUnit: 'g', nutrients: { energy: 65 }, servings: [] })
  expect((await write({ ...input, digest: old.digest })).status).toBe(409)
  // the same sum, but no longer all of it known
  await run(alice, 'foods.update', { id, name: 'Skyr', basisUnit: 'g', nutrients: { energy: 65, fibre: 0 }, servings: [] })
  const two = { ...input, ingredients: [...input.ingredients, { foodId: await added(alice, { name: 'Bran', basisUnit: 'g', nutrients: { energy: 200, fibre: 40 }, servings: [] }).then((f) => f.id), amount: 10, unit: 'g' }] }
  const whole = await shown(two)
  await run(alice, 'foods.update', { id, name: 'Skyr', basisUnit: 'g', nutrients: { energy: 65 }, servings: [] })
  expect((await write({ ...two, digest: whole.digest })).status).toBe(409)
  const recipe = await saved(input)
  const change = { id: recipe.id, name: 'Skyr jar' }
  const seen = await shown(change)
  await run(alice, 'recipes.update', { ...input, id: recipe.id, servings: 3 })
  expect((await write({ ...change, digest: seen.digest })).status).toBe(409)
  expect((await mine()).find((r) => r.id === recipe.id)).toMatchObject({ name: 'Skyr pot', servings: 3 })
})

it('keeps an ingredient whose food was deleted', async () => {
  const id = await food(alice, 'Old jam', 250)
  const recipe = await saved(bowl({ name: 'Toast', ingredients: [{ foodId: oats, amount: 10, unit: 'g' }, { foodId: id, amount: 20, unit: 'g' }] }))
  await run(alice, 'foods.remove', { id })
  const after = await saved({ id: recipe.id, name: 'Jam toast' })
  expect(after.ingredients.map((i) => [i.name, i.amount])).toEqual([['Rolled oats', 10], ['Old jam', 20]])
  expect(after.nutrition.total.energy).toBeCloseTo(90)
})

// A food somebody adds is everybody's on the server (foods/service.ts visibleTo); a version is its maker's.
it('another person’s recipe and version of a food are refused, and not found by their words', async () => {
  const theirs = ((await run(bob, 'recipes.create', { name: 'Secret stew', servings: 1, ingredients: [{ foodId: (await version(bob, 'Bobbean')).id, amount: 10, unit: 'g' }] })).json as { recipe: Recipe }).recipe
  const foodId = theirs.ingredients[0].foodId
  expect((await write({ id: theirs.id, name: 'Mine now', dryRun: true })).status).toBe(404)
  expect((await write({ id: theirs.id, name: 'Mine now', digest: 'any' })).status).toBe(404)
  expect(await write(bowl({ ingredients: [{ foodId: oats, amount: 1, unit: 'g' }, { foodId, amount: 1, unit: 'g' }], dryRun: true }))).toMatchObject({ status: 404, json: { error: { message: 'Ingredient 2: food not found' } } })
  expect((await shown(bowl({ ingredients: [{ text: '10 g bobbean' }] }))).lines).toMatchObject([{ food: null }])
  const [row] = await h.db.select().from(recipes).where(eq(recipes.id, theirs.id))
  expect(row).toMatchObject({ name: 'Secret stew', servings: 1 })
})
