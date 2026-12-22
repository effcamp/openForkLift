import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb, run, signUp } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import { diaryEntries, foods } from '@/db/schema'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let oats: string, milk: string, water: string

const food = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  const ids = await upsertFoods(h.db, [
    food({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5, fibre: 10.1 }, servings: [{ id: 'cup', label: '1 cup', quantity: 81, unit: 'g' }], defaultServingId: 'cup' }),
    food({ sourceId: 'milk', name: 'Milk', basisUnit: 'ml', density: 1.03, nutrients: { energy: 64, protein: 3.3, carbohydrate: 4.8, fat: 3.5 } }),
    food({ sourceId: 'water', name: 'Water', basisUnit: 'ml', nutrients: { energy: 0 } }),
  ])
  ;[oats, milk, water] = ids.map((i) => i.id)
})
afterAll(() => h.close())

const D = '2026-10-01'

describe('logging and totals', () => {
  let entryId: string
  it('logs a serving and scales nutrients', async () => {
    const r = await run(alice, 'diary.add', { date: D, mealSlot: 'breakfast', foodId: oats, amount: 1, unit: 'serving' })
    expect(r.status).toBe(200)
    expect(r.json.entry.nutrients.energy).toBeCloseTo(379 * 0.81)
    expect(r.json.entry.equivalentQuantity).toBe(81)
    expect(r.json.entry.snapshot.license).toBe('CC0-1.0')
    entryId = r.json.entry.id
  })
  it('keeps a quick entry with a weight by weight, so half of it can be logged', async () => {
    const day = '2026-03-03'
    const custom = { name: 'California rolls', nutrients: { energy: 530 }, weightG: 256 }
    const r = await run(alice, 'diary.add', { date: day, mealSlot: 'dinner', custom, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true })
    expect(r.status).toBe(200)
    const { entry } = r.json as { entry: { id: string; nutrients: { energy: number } } }
    expect(entry).toMatchObject({ amount: 256, unit: 'g', equivalentQuantity: 256, equivalentUnit: 'g' })
    expect(entry.nutrients.energy).toBeCloseTo(530)
    const half = await run(alice, 'diary.update', { id: entry.id, amount: 128, unit: 'g' })
    expect((half.json as { entry: typeof entry }).entry.nutrients.energy).toBeCloseTo(265)
  })
  it('changes a quick entry’s name and numbers, and nothing else’s (#302)', async () => {
    const day = '2026-03-04'
    const quick = { date: day, mealSlot: 'dinner', custom: { name: 'Rolls', nutrients: { energy: 530 } }, amount: 2, unit: 'serving', sourceKind: 'custom', estimated: true }
    type Answer = { entry: { id: string } }
    const { entry } = (await run(alice, 'diary.add', quick)).json as Answer
    const custom = { name: 'California rolls', nutrients: { energy: 500, protein: 12 }, weightG: 250 }
    const r = await run(alice, 'diary.update', { id: entry.id, custom, mealSlot: 'lunch' })
    expect(r.status).toBe(200)
    expect((r.json as Answer).entry).toMatchObject({ name: 'California rolls', amount: 250, unit: 'g', mealSlot: 'lunch', estimated: true, nutrients: { energy: 500, protein: 12 }, snapshot: { name: 'California rolls' } })
    const food = (await run(alice, 'diary.add', { date: day, mealSlot: 'dinner', foodId: milk, amount: 200, unit: 'ml' })).json as Answer
    expect((await run(alice, 'diary.update', { id: food.entry.id, custom })).status).toBe(400)
  })
  it('logs ml, custom quick entries and shows meal subtotals and day totals', async () => {
    await run(alice, 'diary.add', { date: D, mealSlot: 'breakfast', foodId: milk, amount: 200, unit: 'ml' })
    await run(alice, 'diary.add', { date: D, mealSlot: 'lunch', custom: { name: 'Canteen pasta', nutrients: { energy: 650, protein: 25 } }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true })
    const d = await run(alice, 'diary.day', { date: D })
    expect(d.status).toBe(200)
    const breakfast = d.json.meals.find((m: { id: string }) => m.id === 'breakfast')
    expect(breakfast.entries).toHaveLength(2)
    expect(breakfast.subtotal.totals.energy).toBeCloseTo(379 * 0.81 + 128)
    const t = d.json.totals.food
    expect(t.totals.energy).toBeCloseTo(379 * 0.81 + 128 + 650)
    // the custom entry knows no fat: fat is a lower bound with one missing entry
    expect(t.flags.fat).toBe('partial')
    expect(t.missing.fat).toBe(1)
    expect(t.totals.fibre).toBeCloseTo(10.1 * 0.81)
    expect(t.missing.fibre).toBe(2)
  })
  it('recomputes when the amount changes and keeps the original snapshot', async () => {
    // the catalogue record changes after logging (e.g. a re-import)
    await h.db.update(foods).set({ nutrients: { energy: 999 } }).where(eq(foods.id, oats))
    const r = await run(alice, 'diary.update', { id: entryId, amount: 2 })
    expect(r.json.entry.nutrients.energy).toBeCloseTo(379 * 0.81 * 2)
    expect(r.json.entry.snapshot.nutrients.energy).toBe(379)
    // a new entry uses the current catalogue values
    const fresh = await run(alice, 'diary.add', { date: D, mealSlot: 'snacks', foodId: oats, amount: 100, unit: 'g' })
    expect(fresh.json.entry.nutrients.energy).toBe(999)
    await run(alice, 'diary.remove', { id: fresh.json.entry.id })
  })
  it('rejects impossible units and unknown meals', async () => {
    const r = await run(alice, 'diary.add', { date: D, mealSlot: 'breakfast', foodId: oats, amount: 100, unit: 'ml' })
    expect(r.status).toBe(422)
    expect(r.json.error.code).toBe('needs_density')
    expect((await run(alice, 'diary.add', { date: D, mealSlot: 'brunch', foodId: oats, amount: 1, unit: 'g' })).status).toBe(400)
  })
  it('keeps a newer change when one that waited on a device arrives late (#505)', async () => {
    const day = '2026-03-05'
    type Answer = { entry: { id: string; amount: number } }
    const { entry } = (await run(alice, 'diary.add', { date: day, mealSlot: 'lunch', foodId: milk, amount: 100, unit: 'ml' })).json as Answer
    const change = async (amount: number, agoMs?: number) =>
      ((await run(alice, 'diary.update', { id: entry.id, amount, agoMs })).json as Answer).entry.amount
    // logged two hours ago
    const HOUR = 3_600_000
    await h.db.update(diaryEntries).set({ updatedAt: new Date(Date.now() - 2 * HOUR) }).where(eq(diaryEntries.id, entry.id))
    expect(await change(150, HOUR)).toBe(150)
    // an older one from another device, then a newer one that waited too
    expect(await change(120, HOUR + 60_000)).toBe(150)
    expect(await change(170, HOUR / 2)).toBe(170)
    // made now, by the other device; the first one's answer was lost and it is sent again
    expect(await change(200)).toBe(200)
    expect(await change(170, HOUR / 2)).toBe(200)
  })
  it('keeps a measured zero distinct from unknown', async () => {
    const r = await run(alice, 'diary.add', { date: '2026-10-05', mealSlot: 'snacks', foodId: water, amount: 500, unit: 'ml' })
    expect(r.json.entry.nutrients).toEqual({ energy: 0 })
    await run(alice, 'diary.remove', { id: r.json.entry.id })
  })
  it('duplicates, copies a meal and repeats a day', async () => {
    const d1 = await run(alice, 'diary.duplicate', { id: entryId, mealSlot: 'snacks' })
    expect(d1.json.entry.mealSlot).toBe('snacks')
    expect(d1.json.entry.sourceKind).toBe('copy')
    const meal = await run(alice, 'diary.copy', { fromDate: D, fromMeal: 'breakfast', toDate: '2026-10-02', toMeal: 'breakfast' })
    expect(meal.json.entries).toHaveLength(2)
    const whole = await run(alice, 'diary.copy', { fromDate: D, toDate: '2026-10-03' })
    expect(whole.json.entries).toHaveLength(4)
    const d3 = await run(alice, 'diary.day', { date: '2026-10-03' })
    const d0 = await run(alice, 'diary.day', { date: D })
    expect(d3.json.totals.food.totals.energy).toBeCloseTo(d0.json.totals.food.totals.energy)
  })
  it('lists recent foods and favourites', async () => {
    const r = await run(alice, 'foods.recent')
    expect(r.json.items.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining([oats, milk]))
    // each comes with the portion logged last, to repeat it in one tap
    const last = r.json.items.find((f: { id: string }) => f.id === oats).last
    expect(last).toMatchObject({ amount: expect.any(Number), unit: expect.any(String), mealSlot: expect.any(String) })
    await run(alice, 'favourites.set', { foodId: milk, on: true })
    expect((await run(alice, 'favourites.list')).json.items[0].id).toBe(milk)
    await run(alice, 'favourites.set', { foodId: milk, on: false })
    expect((await run(alice, 'favourites.list')).json.items).toEqual([])
  })
})

describe('recipes', () => {
  let recipeId: string
  it('calculates nutrition from ingredients', async () => {
    const r = await run(alice, 'recipes.create', { name: 'Overnight oats', servings: 2, ingredients: [{ foodId: oats, amount: 80, unit: 'g' }, { foodId: milk, amount: 300, unit: 'ml' }] })
    expect(r.status).toBe(200)
    recipeId = r.json.recipe.id
    const n = r.json.recipe.nutrition
    // oats changed to 999 kcal/100 g in the catalogue above; the recipe snapshots what it sees now
    expect(n.total.energy).toBeCloseTo(999 * 0.8 + 64 * 3)
    expect(n.perServing.energy).toBeCloseTo(n.total.energy / 2)
    expect(n.rawWeightG).toBeCloseTo(80 + 309)
  })
  it('logs a recipe portion like a food', async () => {
    const e = await run(alice, 'diary.add', { date: '2026-10-04', mealSlot: 'breakfast', recipeId, amount: 1, unit: 'serving', sourceKind: 'recipe' })
    expect(e.status).toBe(200)
    const r = await run(alice, 'recipes.get', { id: recipeId })
    expect(e.json.entry.nutrients.energy).toBeCloseTo(r.json.recipe.nutrition.perServing.energy)
  })
  it('changes what went into one logged recipe, and not the recipe (#308)', async () => {
    // the catalogue's oats say 999 kcal since an earlier test
    const day = '2026-10-05'
    const entryOf = (r: { json: unknown }) => (r.json as { entry: { id: string; name: string; nutrients: { energy: number } } }).entry
    const log = async () => entryOf(await run(alice, 'diary.add', { date: day, mealSlot: 'dinner', recipeId, amount: 1, unit: 'serving:portion', sourceKind: 'recipe' }))
    const [changed, other] = [await log(), await log()]
    const r = await run(alice, 'diary.update', { id: changed.id, recipe: { servings: 1, ingredients: [{ foodId: oats, amount: 100, unit: 'g' }] } })
    expect(r.status).toBe(200)
    expect(entryOf(r)).toMatchObject({ recipeId, name: changed.name, amount: 1, unit: 'serving:portion' })
    expect(entryOf(r).nutrients.energy).toBeCloseTo(999)
    expect(entryOf(r)).toMatchObject({ snapshot: { made: { servings: 1, cookedWeightG: null, ingredients: [{ foodId: oats, name: 'Oats', amount: 100, unit: 'g' }] } } })
    // another portion of it goes by what went in this time
    expect(entryOf(await run(alice, 'diary.update', { id: changed.id, amount: 2 })).nutrients.energy).toBeCloseTo(1998)
    const next = await log()
    expect(next.nutrients.energy).toBeCloseTo(other.nutrients.energy)
    // a food has no ingredients, and nobody changes another's
    const plain = entryOf(await run(alice, 'diary.add', { date: day, mealSlot: 'dinner', foodId: oats, amount: 50, unit: 'g' }))
    const recipe = { servings: 1, ingredients: [{ foodId: oats, amount: 1, unit: 'g' }] }
    expect((await run(alice, 'diary.update', { id: plain.id, recipe })).status).toBe(400)
    expect((await run(bob, 'diary.update', { id: changed.id, recipe })).status).toBe(404)
  })
  it('updates ingredients, lists and deletes', async () => {
    const u = await run(alice, 'recipes.update', { id: recipeId, name: 'Oats bowl', servings: 1, cookedWeightG: 500, ingredients: [{ foodId: milk, amount: 250, unit: 'ml' }] })
    expect(u.json.recipe.nutrition.total.energy).toBeCloseTo(160)
    expect(u.json.recipe.nutrition.weightG).toBe(500)
    expect((await run(alice, 'recipes.list')).json.items).toHaveLength(1)
    expect((await run(alice, 'recipes.update', { id: recipeId, name: 'Bad', servings: 1, ingredients: [{ foodId: oats, amount: 1, unit: 'cup' }] })).status).toBe(422)
  })
  it('is private to its owner', async () => {
    expect((await run(bob, 'recipes.get', { id: recipeId })).status).toBe(404)
    expect((await run(bob, 'recipes.remove', { id: recipeId })).status).toBe(404)
    expect((await run(bob, 'diary.add', { date: D, mealSlot: 'lunch', recipeId, amount: 1, unit: 'serving' })).status).toBe(404)
    expect((await run(alice, 'recipes.remove', { id: recipeId })).status).toBe(200)
  })
})

describe('the diary calendar', () => {
  it('says which meals were logged on which days, and nobody else’s (#324)', async () => {
    const range = { from: '2025-03-01', to: '2025-03-31' }
    const logged = async (user: typeof alice) => (await run(user, 'diary.logged', range)).json as { first: string | null; days: Record<string, string[]> }
    expect((await logged(alice)).days).toEqual({})
    const ids: string[] = []
    const add = async (date: string, mealSlot: string) =>
      ids.push(((await run(alice, 'diary.add', { date, mealSlot, foodId: oats, amount: 50, unit: 'g' })).json as { entry: { id: string } }).entry.id)
    for (const meal of ['lunch', 'breakfast', 'lunch', 'drinks']) await add('2025-03-04', meal)
    await add('2025-03-06', 'drinks')
    expect(await logged(alice)).toEqual({ first: '2025-03-04', days: { '2025-03-04': ['breakfast', 'lunch'] } })
    expect((await logged(bob)).days).toEqual({})
    for (const id of ids) await run(alice, 'diary.remove', { id })
  })
})

describe('saved meals', () => {
  it('saves a meal from entries and logs it again', async () => {
    const d = await run(alice, 'diary.day', { date: D })
    const ids = d.json.meals.find((m: { id: string }) => m.id === 'breakfast').entries.map((e: { id: string }) => e.id)
    const s = await run(alice, 'savedMeals.create', { name: 'Usual breakfast', entryIds: ids })
    expect(s.status).toBe(200)
    const list = await run(alice, 'savedMeals.list')
    expect(list.json.items[0].totals.totals.energy).toBeGreaterThan(0)
    const l = await run(alice, 'savedMeals.log', { id: s.json.meal.id, date: '2026-10-09', mealSlot: 'breakfast' })
    expect(l.json.entries).toHaveLength(ids.length)
    expect((await run(bob, 'savedMeals.log', { id: s.json.meal.id, date: '2026-10-09', mealSlot: 'breakfast' })).status).toBe(404)
    expect((await run(bob, 'savedMeals.create', { name: 'Steal', entryIds: ids })).status).toBe(404)
    expect((await run(alice, 'savedMeals.remove', { id: s.json.meal.id })).status).toBe(200)
  })
  it('copies a meal under another name, once per tap (#325)', async () => {
    const day = '2026-10-20'
    const entry = ((await run(alice, 'diary.add', { date: day, mealSlot: 'breakfast', foodId: oats, amount: 60, unit: 'g' })).json as { entry: { id: string } }).entry.id
    const { id } = ((await run(alice, 'savedMeals.create', { name: 'Oats', entryIds: [entry] })).json as { meal: { id: string } }).meal
    expect((await run(bob, 'savedMeals.duplicate', { id, name: 'Mine' })).status).toBe(404)
    const copy = { id, name: 'Oats (copy)', key: 'copy-1' }
    const made = (await run(alice, 'savedMeals.duplicate', copy)).json as { meal: { id: string } }
    expect((await run(alice, 'savedMeals.duplicate', copy)).json).toEqual(made)
    await run(alice, 'savedMeals.remove', { id })
    const { items } = (await run(alice, 'savedMeals.list')).json as { items: { id: string; name: string }[] }
    expect(items.filter((m) => m.name.startsWith('Oats (copy)'))).toMatchObject([{ id: made.meal.id, items: [{ name: 'Oats', amount: 60 }] }])
    await run(alice, 'savedMeals.remove', { id: made.meal.id })
  })
  it('changes its name, amounts and foods, and no day it was logged on (#308)', async () => {
    const day = '2026-10-11'
    const ids: string[] = []
    for (const amount of [60, 80]) ids.push(((await run(alice, 'diary.add', { date: day, mealSlot: 'breakfast', foodId: oats, amount, unit: 'g' })).json as { entry: { id: string } }).entry.id)
    const { id } = ((await run(alice, 'savedMeals.create', { name: 'Oats twice', entryIds: ids })).json as { meal: { id: string } }).meal
    const items = [{ at: 0, amount: 100, unit: 'g' }, { foodId: milk, amount: 200, unit: 'ml' }]
    expect((await run(bob, 'savedMeals.update', { id, name: 'Mine', items })).status).toBe(404)
    expect((await run(alice, 'savedMeals.update', { id, name: 'Porridge', items: [{ at: 5, amount: 1, unit: 'g' }] })).status).toBe(404)
    expect((await run(alice, 'savedMeals.update', { id, name: 'Porridge', items: [{ at: 0, amount: 1, unit: 'cup' }] })).status).toBe(422)
    expect((await run(alice, 'savedMeals.update', { id, name: 'Porridge', items })).status).toBe(200)
    const { items: list } = (await run(alice, 'savedMeals.list')).json as { items: { id: string; totals: { totals: { energy: number } } }[] }
    const meal = list.find((m) => m.id === id)
    expect(meal).toMatchObject({ name: 'Porridge', items: [{ name: 'Oats', amount: 100 }, { name: 'Milk', foodId: milk, amount: 200, unit: 'ml' }] })
    expect(meal?.totals.totals.energy).toBeCloseTo(999 + 128)
    const d = (await run(alice, 'diary.day', { date: day })).json as { totals: { food: { totals: { energy: number } } } }
    expect(d.totals.food.totals.energy).toBeCloseTo(999 * 1.4)
    await run(alice, 'savedMeals.remove', { id })
  })
})

describe('meal plan', () => {
  it('links entries to their saved meal, keeps the plan tidy and drops a deleted meal from it', async () => {
    const d = await run(alice, 'diary.day', { date: D })
    const ids = d.json.meals.find((m: { id: string }) => m.id === 'breakfast').entries.map((e: { id: string }) => e.id)
    const s = await run(alice, 'savedMeals.create', { name: 'Plan breakfast', entryIds: ids })
    const mealId = s.json.meal.id
    // the entries it was made from count as that meal, so planned on their day it shows as eaten
    const again = await run(alice, 'diary.day', { date: D })
    expect(again.json.meals.find((m: { id: string }) => m.id === 'breakfast').entries.every((e: { savedMealId: string }) => e.savedMealId === mealId)).toBe(true)
    // ticked on another day: the logged entries carry the meal too
    const l = await run(alice, 'savedMeals.log', { id: mealId, date: '2026-10-12', mealSlot: 'breakfast' })
    expect(l.json.entries.every((e: { savedMealId: string }) => e.savedMealId === mealId)).toBe(true)

    // repeats merge, weekdays come once each and sorted, a line without days goes
    const p = await run(alice, 'me.update', { settings: { mealPlan: [
        { id: 'a1', mealId, slot: 'breakfast', days: [5, 1, 1] },
        { id: 'a2', mealId, slot: 'breakfast', days: [3] },
        { id: 'a3', mealId, slot: 'lunch', days: [] },
      ] } })
    expect(p.status).toBe(200)
    expect(p.json.user.settings.mealPlan).toEqual([{ id: 'a1', mealId, slot: 'breakfast', days: [1, 3, 5] }])
    expect((await run(alice, 'me.update', { settings: { mealPlan: [{ id: 'a1', mealId, slot: 'breakfast', days: [7] }] } })).status).toBe(400)
    expect((await run(alice, 'me.update', { settings: { mealPlan: [{ id: 'a1', mealId: 'nope', slot: 'breakfast', days: [1] }] } })).status).toBe(400)

    // skipped on one day: kept with the plan
    const skipped = [{ id: 'a1', mealId: String(mealId), slot: 'breakfast', days: [1], skip: ['2026-10-12'] }]
    expect(await run(alice, 'me.update', { settings: { mealPlan: skipped } })).toMatchObject({ json: { user: { settings: { mealPlan: skipped } } } })

    // the saved meal deleted: it leaves the plan, the entries stay and just lose the link
    expect((await run(alice, 'savedMeals.remove', { id: mealId })).status).toBe(200)
    const me = await run(alice, 'me.get')
    expect(me.json.user.settings.mealPlan).toEqual([])
    const after = await run(alice, 'diary.day', { date: '2026-10-12' })
    const b = after.json.meals.find((m: { id: string }) => m.id === 'breakfast').entries
    expect(b.length).toBe(ids.length)
    expect(b.every((e: { savedMealId: string | null }) => e.savedMealId === null)).toBe(true)
  })
})

describe('data isolation', () => {
  it("another user cannot read, edit, copy or delete someone's diary", async () => {
    const d = await run(alice, 'diary.day', { date: D })
    const id = d.json.meals[0].entries[0].id
    expect((await run(bob, 'diary.day', { date: D })).json.meals.every((m: { entries: unknown[] }) => m.entries.length === 0)).toBe(true)
    expect((await run(bob, 'diary.update', { id, amount: 5 })).status).toBe(404)
    expect((await run(bob, 'diary.remove', { id })).status).toBe(404)
    expect((await run(bob, 'diary.duplicate', { id })).status).toBe(404)
    const c = await run(bob, 'diary.copy', { fromDate: D, toDate: '2026-10-08' })
    expect(c.json.entries).toHaveLength(0)
    expect((await run(alice, 'diary.day', { date: D })).json.meals[0].entries[0].amount).toBe(2)
  })
})

describe('drinks', () => {
  const drink = (name: string, per100: Record<string, number>) => ({
    name,
    source: 'drink',
    basisUnit: 'ml',
    nutrients: per100,
    servings: [{ id: 'glass', label: 'glass', quantity: 250, unit: 'ml' }],
    defaultServingId: 'glass',
  })
  it('keeps drinks apart from meals, sums their volume and counts what they contain', async () => {
    const u = await signUp('drinker')
    const D = '2026-10-09'
    expect((await run(u, 'diary.add', { date: D, mealSlot: 'drinks', amount: 1, unit: 'serving:glass', sourceKind: 'drink', snapshot: drink('Water', { energy: 0, protein: 0, carbohydrate: 0, fat: 0, sugars: 0, fibre: 0, alcohol: 0 }) })).status).toBe(200)
    await run(u, 'diary.add', { date: D, mealSlot: 'drinks', amount: 330, unit: 'ml', sourceKind: 'drink', estimated: true, snapshot: drink('Cola', { energy: 42, carbohydrate: 10.6, sugars: 10.6 }) })
    await run(u, 'diary.add', { date: D, mealSlot: 'drinks', amount: 0.5, unit: 'l', sourceKind: 'drink', estimated: true, snapshot: drink('Beer', { energy: 43, alcohol: 3.9, carbohydrate: 3.6 }) })
    const r = await run(u, 'diary.day', { date: D })
    expect(r.json.meals.map((m: { id: string }) => m.id)).not.toContain('drinks')
    expect(r.json.drinks.ml).toBe(580) // the beer does not count toward the water goal
    expect(r.json.drinks.entries).toHaveLength(3)
    expect(r.json.totals.food.totals.sugars).toBeCloseTo(34.98, 1)
    expect(r.json.totals.food.totals.alcohol).toBeCloseTo(19.5, 1)
    expect(Math.round(r.json.totals.food.totals.energy)).toBe(354) // 138.6 + 215
  })

  it('a drink logged with a meal counts toward the water goal too, but oil by the spoon does not', async () => {
    const ids = await upsertFoods(h.db, [
      food({ sourceId: 'energy', name: 'Energy drink', basisUnit: 'ml', nutrients: { energy: 47, carbohydrate: 11 } }),
      food({ sourceId: 'oil', name: 'Olive oil', basisUnit: 'ml', nutrients: { energy: 824, fat: 91.6 } }),
      food({ sourceId: 'wine', name: 'Red wine', basisUnit: 'ml', nutrients: { energy: 85, alcohol: 10.6 } }),
    ])
    const D = '2026-10-21'
    const log = (mealSlot: string, foodId: string, amount: number, unit = 'ml') => run(bob, 'diary.add', { date: D, mealSlot, foodId, amount, unit })
    expect((await log('lunch', ids[0].id, 500)).status).toBe(200)
    await log('lunch', ids[1].id, 15)
    await log('dinner', ids[2].id, 200)
    await log('lunch', oats, 80, 'g')
    await log('drinks', water, 250)
    // a scanned bottle and a USDA drink: the catalogue has both per 100 g, a portion or the name says what they are
    const byWeight = await upsertFoods(h.db, [
      food({ sourceId: 'icetea', name: 'Ice Tea Peach', nutrients: { energy: 1 }, servings: [{ id: 'serving', label: '500 ml', quantity: 500, unit: 'g' }] }),
      food({ sourceId: 'bottle', name: 'Pfirsich Zero', nutrients: { energy: 1 }, servings: [{ id: 'serving', label: '330 ml', quantity: 330, unit: 'g' }] }),
      food({ sourceId: 'monster', name: 'Energy drink (Monster)', nutrients: { energy: 47 } }),
      food({ sourceId: 'choc', name: 'Milk chocolate', nutrients: { energy: 535 } }),
    ])
    await log('lunch', byWeight[0].id, 1, 'serving:serving')
    await log('snacks', byWeight[1].id, 1, 'serving:serving')
    await log('snacks', byWeight[2].id, 500, 'g')
    await log('snacks', byWeight[3].id, 100, 'g')
    const r = await run(bob, 'diary.day', { date: D })
    expect(r.json.drinks).toMatchObject({ ml: 2080, mealMl: 1830 })
    // the Drinks section still lists only what was logged there
    expect(r.json.drinks.entries).toHaveLength(1)
  })
  it('plain water never makes the day look incomplete', async () => {
    const u = await signUp('water-only')
    const D = '2026-10-09'
    await run(u, 'diary.add', { date: D, mealSlot: 'lunch', custom: { name: 'Meal', nutrients: { energy: 600, protein: 40, carbohydrate: 60, fat: 20 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
    await run(u, 'diary.add', { date: D, mealSlot: 'drinks', amount: 500, unit: 'ml', sourceKind: 'drink', snapshot: drink('Water', { energy: 0, protein: 0, carbohydrate: 0, fat: 0, sugars: 0, fibre: 0, alcohol: 0 }) })
    const r = await run(u, 'diary.day', { date: D })
    expect(r.json.totals.food.flags.energy).not.toBe('partial')
    expect(r.json.totals.food.flags.protein).not.toBe('partial')
    expect(r.json.totals.food.totals.energy).toBe(600)
  })
})

describe('offline retries (a retry key)', () => {
  it('a repeated write with the same key logs once and answers the same; keys are per user', async () => {
    const body = { date: '2026-03-03', mealSlot: 'breakfast', foodId: oats, amount: 40, unit: 'g', sourceKind: 'search' }
    const a = await run(alice, 'diary.add', { key: 'k-1', ...body })
    const b = await run(alice, 'diary.add', { key: 'k-1', ...body })
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(b.json.entry.id).toBe(a.json.entry.id)
    const d = await run(alice, 'diary.day', { date: '2026-03-03' })
    expect(d.json.meals.find((m: { id: string }) => m.id === 'breakfast').entries).toHaveLength(1)
    // the same key from someone else is a different write
    const c = await run(bob, 'diary.add', { key: 'k-1', ...body })
    expect(c.json.entry.id).not.toBe(a.json.entry.id)
    // a failed attempt is not remembered, so the retry can succeed
    const bad = await run(alice, 'diary.add', { key: 'k-2', ...body, foodId: crypto.randomUUID() })
    expect(bad.status).toBe(404)
    expect((await run(alice, 'diary.add', { key: 'k-2', ...body })).status).toBe(200)
  })
})

describe('retry keys: one key, one operation', () => {
  it('the same key on another write is a new write, and a push claim never answers for a client', async () => {
    const { idempotencyKeys } = await import('@/db/schema')
    const body = { date: '2026-03-05', mealSlot: 'breakfast', foodId: oats, amount: 40, unit: 'g', sourceKind: 'search' }
    const sup = await run(alice, 'supplements.create', { name: 'Powder', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [] })
    const w = await run(alice, 'intakes.take', { key: 'same-1', supplementId: sup.json.supplement.id, servings: 1, date: '2026-03-05' })
    expect(w.status).toBe(200)
    const e = await run(alice, 'diary.add', { key: 'same-1', ...body })
    expect(e.status).toBe(200)
    expect(e.json.entry?.id).toBeTruthy()
    // the reminders claim keys like push:log:<date> with an empty answer in the same table
    await h.db.insert(idempotencyKeys).values({ userId: alice.id, key: 'push:log:2026-03-05', status: 200, response: null })
    const p = await run(alice, 'diary.add', { key: 'push:log:2026-03-05', ...body })
    expect(p.status).toBe(200)
    expect(p.json.entry?.id).toBeTruthy()
    // an answer stored under the bare key before keys were scoped is still replayed once
    await h.db.insert(idempotencyKeys).values({ userId: alice.id, key: 'old-1', status: 201, response: { entry: { id: 'from-before' } } })
    const o = await run(alice, 'diary.add', { key: 'old-1', ...body })
    expect(o.json.entry.id).toBe('from-before')
  })
})

describe('retry keys: two at once', () => {
  it('a key that is being worked on answers "in progress"', async () => {
    const { idempotencyKeys } = await import('@/db/schema')
    const body = { date: '2026-03-04', mealSlot: 'breakfast', foodId: oats, amount: 40, unit: 'g', sourceKind: 'search' }
    await h.db.insert(idempotencyKeys).values({ userId: alice.id, key: 'POST /api/v1/diary/entries busy-1', status: 0, response: null })
    const r = await run(alice, 'diary.add', { key: 'busy-1', ...body })
    expect(r.status).toBe(409)
    expect(r.json.error.code).toBe('in_progress')
  })
})
