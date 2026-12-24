// "What does 1/2 cup weigh?" (#575): a person's own answer for a food, wherever they use it.
import { eq } from 'drizzle-orm'
import type { FoodOp } from '@forklift/contract/food/ops'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { foods } from '@/db/schema'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { ask as askAs, exportedJson, freshDb, run, signUp, type Person } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let ann: Person
let ben: Person
let beans: string
let yogurt: string
const D = '2026-12-01'
const base = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'off', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'Open Food Facts', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const label = { id: 'serving', label: '1/2 cup (125 ml)', quantity: 125, unit: 'ml' as const }

beforeAll(async () => {
  h = await freshDb()
  const made = await upsertFoods(h.db, [
    base({ sourceId: '4006381333931', barcode: '4006381333931', name: 'Black beans', nutrients: { energy: 100 }, servings: [label] }),
    base({ sourceId: 'y', name: 'Yogurt', basisUnit: 'ml', nutrients: { energy: 70 }, servings: [label], defaultServingId: 'serving' }),
  ])
  const id = (sourceId: string) => made.find((f) => f.sourceId === sourceId)?.id ?? ''
  beans = id('4006381333931')
  yogurt = id('y')
})
beforeEach(async () => {
  ann = await signUp('ann')
  ben = await signUp('ben')
})
afterAll(() => h.close())

const ask = <K extends FoodOp>(op: K, input: object = {}, who = ann) => askAs(who, op, input)
const say = (grams: number | null, foodId = beans) => ask('volumeWeights.set', { foodId, amount: 125, unit: 'ml', grams })
const portion = (amount: number, unit: string, foodId: string) => ({ date: D, mealSlot: 'lunch', foodId, amount, unit })
const add = async (amount: number, unit: string, foodId = beans) => (await ask('diary.add', portion(amount, unit, foodId))).entry
const kcal = async (amount: number, unit: string, foodId = beans) => (await add(amount, unit, foodId)).nutrients.energy ?? 0
const refused = async (op: FoodOp, input: object, who = ann) => (await run(who, op, input)).status
const cannotAdd = (amount: number, unit: string, foodId = beans, who = ann) => refused('diary.add', portion(amount, unit, foodId), who)

describe('what a volume weighs', () => {
  it('makes ml, cups and the label’s serving work, for the one who said it', async () => {
    expect(await cannotAdd(1, 'serving:serving')).toBe(422)
    expect(await say(87.5)).toEqual({ density: 0.7 })
    expect(await kcal(1, 'serving:serving')).toBeCloseTo(87.5)
    expect(await kcal(1, 'cup')).toBeCloseTo(165.6, 1)
    expect(await kcal(100, 'g')).toBeCloseTo(100)
    expect(await cannotAdd(1, 'cup', beans, ben)).toBe(422)
    // the shared food is as it was
    expect((await h.db.select().from(foods).where(eq(foods.id, beans)))[0].density).toBeNull()
    expect((await ask('volumeWeights.list')).items).toEqual([{ foodId: beans, amount: 125, unit: 'ml', grams: 87.5 }])
    expect((await ask('volumeWeights.list', {}, ben)).items).toEqual([])
  })

  it('makes grams work for a food with values per 100 ml', async () => {
    expect(await cannotAdd(130, 'g', yogurt)).toBe(422)
    await say(130, yogurt)
    expect(await kcal(130, 'g', yogurt)).toBeCloseTo(87.5)
  })

  it('a new answer changes no day, and a forgotten one leaves it editable', async () => {
    await say(87.5)
    const entry = await add(1, 'cup')
    await say(100)
    expect((await ask('diary.day', { date: D })).totals.food.totals.energy).toBeCloseTo(entry.nutrients.energy ?? 0)
    expect(await say(null)).toEqual({ density: null })
    expect(await cannotAdd(1, 'cup')).toBe(422)
    expect((await ask('diary.update', { id: entry.id, amount: 2 })).entry.nutrients.energy).toBeCloseTo(2 * (entry.nutrients.energy ?? 0))
  })

  it('an entry logged in grams before can become a cup, or a portion named since', async () => {
    const entry = await add(100, 'g')
    await say(87.5)
    expect((await ask('diary.update', { id: entry.id, amount: 1, unit: 'cup' })).entry.nutrients.energy).toBeCloseTo(165.6, 1)
    const { serving } = await ask('servings.add', { foodId: beans, label: 'my mug', quantity: 300, unit: 'ml' })
    expect((await ask('diary.update', { id: entry.id, amount: 1, unit: `serving:${serving.id}` })).entry.nutrients.energy).toBeCloseTo(210)
  })

  it('refuses what no food weighs, and a food with nothing to convert', async () => {
    expect(await run(ann, 'volumeWeights.set', { foodId: beans, amount: 1, unit: 'tbsp', grams: 870 })).toMatchObject({ status: 422, json: { error: { code: 'implausible_weight' } } })
    const [bar] = await upsertFoods(h.db, [base({ sourceId: 'b', name: 'Bar', basisUnit: 'serving', nutrients: { energy: 200 } })])
    expect(await refused('volumeWeights.set', { foodId: bar.id, amount: 1, unit: 'cup', grams: 87 })).toBe(400)
    expect(await refused('volumeWeights.set', { foodId: crypto.randomUUID(), amount: 1, unit: 'cup', grams: 87 })).toBe(404)
  })

  it('counts in a recipe, in one saved before too, and in a saved meal', async () => {
    const cook = { name: 'Chili', servings: 1, ingredients: [{ foodId: beans, amount: 1, unit: 'cup' }] }
    expect(await refused('recipes.create', cook)).toBe(422)
    await say(87.5)
    const { recipe } = await ask('recipes.create', cook)
    expect(recipe.nutrition).toMatchObject({ total: { energy: expect.closeTo(165.6, 1) as number }, rawWeightG: expect.closeTo(165.6, 1) as number })
    await say(100)
    expect((await ask('recipes.get', { id: recipe.id })).recipe.nutrition.total.energy).toBeCloseTo(189.3, 1)
    await say(null)
    expect((await ask('recipes.list')).items[0]?.nutrition.total.energy).toBeCloseTo(165.6, 1) // as it was saved
    await ask('recipes.update', { id: recipe.id, name: 'Chili 2', servings: 1, ingredients: [{ foodId: beans, amount: 2, unit: 'cup' }] })

    const entry = await add(100, 'g')
    const { meal } = await ask('savedMeals.create', { name: 'Beans', entryIds: [entry.id] })
    await say(87.5)
    const changed = await ask('savedMeals.update', { id: meal.id, name: 'Beans', items: [{ foodId: beans, amount: 1, unit: 'cup' }] })
    expect(changed.meal.items[0]).toMatchObject({ unit: 'cup', snapshot: { density: 0.7 } })
    // one it had in grams already, now by the cup
    const again = await ask('savedMeals.create', { name: 'More', entryIds: [entry.id] })
    const cup = await ask('savedMeals.update', { id: again.meal.id, name: 'More', items: [{ at: 0, amount: 1, unit: 'cup' }] })
    expect(cup.meal.items[0]).toMatchObject({ unit: 'cup', snapshot: { density: 0.7 } })
  })

  it('a cup that was logged can go in a recipe, though the answer was forgotten since', async () => {
    await say(87.5)
    await add(1, 'cup')
    await say(null)
    const { recipe } = await ask('recipes.create', { name: 'Chili', servings: 1, ingredients: [{ foodId: beans, amount: 1, unit: 'cup' }] })
    expect(recipe.nutrition.total.energy).toBeCloseTo(165.6, 1)
  })

  it('a version in grams keeps a serving in ml, and does not start with it', async () => {
    const servings = [{ label: '1/2 cup', quantity: 125, unit: 'ml' }]
    const { food } = await ask('foods.create', { name: 'Black beans', basisUnit: 'g', nutrients: { energy: 100 }, servings, copyOf: beans })
    expect(food).toMatchObject({ servings: [{ unit: 'ml' }], defaultServingId: null })
  })

  it('reads "1/2 cup of black beans" from a list', async () => {
    const line = async () => (await ask('foods.describe', { text: '1 cup black beans' })).items[0]
    await say(87.5)
    expect(await line()).toMatchObject({ amount: 1, unit: 'cup', food: { id: beans, density: 0.7 } })
  })

  it('counts in a recipe an assistant writes', async () => {
    const input = { name: 'Chili', servings: 1, ingredients: [{ foodId: beans, amount: 1, unit: 'cup' }], dryRun: true }
    expect((await ask('recipes.write', input)).lines[0].problem).toMatch(/^1 cup: /)
    await say(87.5)
    const { lines, recipe } = await ask('recipes.write', input)
    expect(lines[0]).toMatchObject({ amount: 1, unit: 'cup', problem: null })
    expect(recipe?.nutrition.total.energy).toBeCloseTo(165.6, 1)
  })

  it('moves along with "Correct it", and back', async () => {
    await say(87.5)
    const { recipe } = await ask('recipes.create', { name: 'Chili', servings: 1, ingredients: [{ foodId: beans, amount: 1, unit: 'cup' }] })
    const entry = await add(1, 'cup')
    const { meal } = await ask('savedMeals.create', { name: 'Beans', entryIds: [entry.id] })
    const body = { name: 'Black beans', basisUnit: 'g', nutrients: { energy: 200 }, servings: [], barcode: '4006381333931' }
    const { food } = await ask('foods.create', { ...body, copyOf: beans })
    expect(food.density).toBeNull() // the answer is beside the food, not in it
    expect((await ask('volumeWeights.list')).items).toEqual([{ foodId: food.id, amount: 125, unit: 'ml', grams: 87.5 }])
    expect(await kcal(1, 'cup', food.id)).toBeCloseTo(331.2, 1)
    expect((await ask('recipes.get', { id: recipe.id })).recipe.nutrition.total.energy).toBeCloseTo(331.2, 1)
    const items = async () => (await ask('savedMeals.list')).items.find((m) => m.id === meal.id)
    expect((await items())?.totals.totals.energy).toBeCloseTo(331.2, 1)
    // said of the original by a phone that does not know of the version yet
    await say(100)
    expect((await ask('volumeWeights.list')).items).toEqual([{ foodId: food.id, amount: 125, unit: 'ml', grams: 100 }])

    await ask('foods.remove', { id: food.id })
    expect((await ask('volumeWeights.list')).items).toEqual([{ foodId: beans, amount: 125, unit: 'ml', grams: 100 }])
    expect((await ask('recipes.get', { id: recipe.id })).recipe.nutrition.total.energy).toBeGreaterThan(300)
  })

  it('is in the export, and a cup of it is no water', async () => {
    await say(87.5)
    await add(1, 'cup')
    expect((await exportedJson(ann)) as { volumeWeights: unknown }).toMatchObject({ volumeWeights: [{ foodId: beans, grams: 87.5 }] })
    expect((await ask('diary.day', { date: D })).drinks.ml).toBe(0)
  })
})
