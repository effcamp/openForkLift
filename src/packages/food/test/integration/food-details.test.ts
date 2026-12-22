// A note and pictures on any food, and one's own version of a catalogue food, which takes over all that
// hung on the original and gives it back when it is deleted. What was logged never changes.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FoodOp, FoodOps } from '@forklift/contract/food/ops'
import { exportedJson, freshDb, run, signUp } from '../helpers'
import { pictureHashes } from '@/modules/foods/details'
import { upsertFoods } from '@/modules/foods/service'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => h.close())
beforeEach(() => resetRateLimits())

const DAY = '2026-12-01'
let n = 0
/** Twelve digits with their check digit. */
const ean = (d: string) => d + ((10 - (Array.from(d).reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10)
const catalogued = async (over: Partial<Parameters<typeof upsertFoods>[1][number]> = {}) => {
  const code = ean(`20012345${String(1000 + n++)}`)
  const [f] = await upsertFoods(h.db, [
    {
      source: 'off', sourceId: code, name: `Crackers ${n}`, brand: 'Bakery', category: null, barcode: code, barcodeAliases: [], basisUnit: 'g',
      nutrients: { energy: 400, protein: 8, vitamin_c: 3 }, nutrientFlags: {}, density: null,
      servings: [{ id: 'p7', label: '1 cracker', quantity: 10, unit: 'g' }, { id: 'p8', label: '1 pack', quantity: 40, unit: 'g' }], defaultServingId: 'p7',
      packageQuantity: 200, packageUnit: 'g', ingredientsText: 'wheat, salt', imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'Open Food Facts',
      sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null, ...over,
    },
  ])
  return { id: f.id, code, name: over.name ?? `Crackers ${n}` }
}
const ok = async <K extends FoodOp>(op: K, input?: object, who = alice): Promise<FoodOps[K]['out']> => {
  const r = await run(who, op, input)
  expect(r.status, `${op} ${JSON.stringify(r.json)}`).toBe(200)
  return r.json as FoodOps[K]['out']
}
const file = (c: string) => ({ hash: c.repeat(64), mime: 'image/webp', size: 180_000, width: 1600, height: 1200 })
const picture = (c: string, small: string) => ({ ...file(c), poster: { ...file(small), size: 9000, width: 480, height: 360 } })
const names = (r: { items: { name: string }[] }) => r.items.map((f) => f.name)

describe('note and pictures', () => {
  it('a catalogue food keeps a note, for the person who wrote it', async () => {
    const f = await catalogued()
    expect(await ok('foods.details', { id: f.id })).toEqual({ note: null, pictures: [] })
    expect((await ok('foods.note', { foodId: f.id, note: 'In the green tin' })).note).toBe('In the green tin')
    expect((await ok('foods.note', { foodId: f.id, note: 'In the blue tin' })).note).toBe('In the blue tin')
    expect((await ok('foods.details', { id: f.id }, bob)).note).toBeNull()
    expect((await ok('foods.note', { foodId: f.id, note: '' })).note).toBeNull()
  })
  it('pictures stay in the order they were taken, one of each however often it is sent, and are named to the media store', async () => {
    const f = await catalogued()
    await ok('foods.addPicture', { foodId: f.id, picture: picture('a', 'b') })
    await ok('foods.addPicture', { foodId: f.id, picture: file('c') })
    const { pictures } = await ok('foods.addPicture', { foodId: f.id, picture: picture('a', 'b') })
    expect(pictures).toEqual([picture('a', 'b'), { ...file('c'), poster: null }])
    expect((await pictureHashes(h.db)).toSorted()).toEqual(['a', 'b', 'c'].map((c) => c.repeat(64)))
    expect((await ok('foods.removePicture', { foodId: f.id, hash: 'a'.repeat(64) })).pictures).toHaveLength(1)
    expect(await pictureHashes(h.db)).toEqual(['c'.repeat(64)])
    await ok('foods.removePicture', { foodId: f.id, hash: 'c'.repeat(64) })
  })
  it('a food has at most eight', async () => {
    const f = await catalogued()
    for (const c of '12345678') await ok('foods.addPicture', { foodId: f.id, picture: file(c) })
    expect((await run(alice, 'foods.addPicture', { foodId: f.id, picture: file('9') })).status).toBe(422)
    for (const c of '12345678') await ok('foods.removePicture', { foodId: f.id, hash: c.repeat(64) })
  })
  it('are in the export, stay when it is used up, and go with a food of one’s own', async () => {
    const id = (await ok('foods.create', { name: 'Jam', basisUnit: 'g', nutrients: { energy: 250 }, servings: [] })).food.id
    await ok('foods.note', { foodId: id, note: 'From the market' })
    await ok('foods.addPicture', { foodId: id, picture: file('d') })
    await ok('pantry.put', { foodId: id })
    await ok('pantry.take', { foodId: id })
    const kept = await exportedJson(alice)
    expect(kept.foodNotes).toMatchObject([{ foodId: id, note: 'From the market' }])
    expect(kept.foodPictures).toMatchObject([{ foodId: id, file: file('d') }])
    await ok('foods.remove', { id })
    const after = await exportedJson(alice)
    expect([after.foodNotes, after.foodPictures]).toEqual([[], []])
  })
})

describe('one’s own version of a catalogue food', () => {
  const correct = (f: { id: string; name: string; code: string }, over: object = {}) =>
    ok('foods.create', {
      name: f.name + ' (right)', brand: 'Bakery', barcode: f.code, basisUnit: 'g', nutrients: { energy: 420, protein: 9 },
      servings: [{ label: '1 pack', quantity: 40, unit: 'g' }, { label: '1 bowl', quantity: 60, unit: 'g' }], packageQuantity: 180, copyOf: f.id, ...over,
    }).then((r) => r.food)
  const energyOf = async () => Math.round((await ok('diary.day', { date: DAY })).totals.food.totals.energy ?? 0)

  it('takes over everything, stands in for it, and gives it all back when it is deleted', async () => {
    const f = await catalogued({ name: 'Zwieback' })
    await ok('diary.add', { date: DAY, mealSlot: 'breakfast', foodId: f.id, amount: 2, unit: 'serving:p8', sourceKind: 'search' })
    const entry = (await ok('diary.add', { date: DAY, mealSlot: 'lunch', foodId: f.id, amount: 1, unit: 'serving:p8', sourceKind: 'search' })).entry
    const recipe = (await ok('recipes.create', { name: 'Soup', servings: 1, ingredients: [{ foodId: f.id, amount: 100, unit: 'g' }] })).recipe.id
    await ok('savedMeals.create', { name: 'Lunch', entryIds: [entry.id] })
    await ok('favourites.set', { foodId: f.id, on: true })
    await ok('servings.add', { foodId: f.id, label: 'my handful', quantity: 25, unit: 'g' })
    await ok('pantry.put', { foodId: f.id })
    await ok('foods.note', { foodId: f.id, note: 'Top shelf' })
    await ok('foods.addPicture', { foodId: f.id, picture: file('e') })
    expect(await energyOf()).toBe(480)

    const mine = await correct(f)
    expect(mine).toMatchObject({ copyOf: f.id, ingredientsText: 'wheat, salt' })
    // the portion it was logged in is still that portion
    expect(mine.servings.map((s) => s.id)).toEqual(['p8', 's1'])
    const seen = async (name: string) => {
      expect(names(await ok('foods.search', { q: f.name, page: 1, pageSize: 20 }))).toEqual([name])
      expect(names(await ok('foods.recent'))).toEqual([name])
      expect(names(await ok('foods.frequent', { today: DAY }))).toEqual([name])
      expect(names(await ok('favourites.list'))).toEqual([name])
      expect((await ok('pantry.list')).items.map((i) => i.food?.name)).toEqual([name])
      expect(await ok('foods.barcode', { code: f.code })).toMatchObject({ food: { name } })
    }
    await seen(mine.name)
    expect(await ok('foods.details', { id: mine.id })).toMatchObject({ note: 'Top shelf', pictures: [file('e')] })
    expect((await ok('servings.list')).items).toMatchObject([{ foodId: mine.id, label: 'my handful' }])
    // a recipe and a saved meal go by the food as it is now; what was logged stays
    const meal = async () => (await ok('savedMeals.list')).items[0].items[0]
    expect(await meal()).toMatchObject({ foodId: mine.id, name: mine.name, amount: 1, unit: 'serving:p8', snapshot: { nutrients: { energy: 420 } } })
    expect((await ok('recipes.get', { id: recipe })).recipe.ingredients[0]).toMatchObject({ foodId: mine.id, snapshot: { nutrients: { energy: 420 } } })
    expect(await energyOf()).toBe(480)
    // it is no copy to clear up, and there is one
    expect((await ok('foods.duplicates', { id: mine.id })).candidates).toEqual([])
    // the answer was lost and it is sent again: the same one
    expect(await correct(f)).toMatchObject({ id: mine.id, copyOf: f.id })
    // for somebody else the original is still there
    expect(names(await ok('foods.search', { q: f.name, page: 1, pageSize: 20 }, bob))).toContain(f.name)

    // it is changed like any food of one's own, and keeps the barcode they share
    await ok('foods.update', { id: mine.id, name: mine.name, barcode: f.code, basisUnit: 'g', nutrients: { energy: 430 }, servings: [] })
    expect(await meal()).toMatchObject({ amount: 40, unit: 'g', snapshot: { nutrients: { energy: 430 } } })

    await ok('foods.remove', { id: mine.id })
    await seen(f.name)
    expect(await ok('foods.details', { id: f.id })).toMatchObject({ note: 'Top shelf', pictures: [file('e')] })
    expect((await ok('servings.list')).items).toMatchObject([{ foodId: f.id }])
    expect(await meal()).toMatchObject({ foodId: f.id, snapshot: { nutrients: { energy: 430 } } })
    // the recipe keeps the numbers it had
    expect((await ok('recipes.get', { id: recipe })).recipe.ingredients[0]).toMatchObject({ foodId: f.id, snapshot: { nutrients: { energy: 430 } } })
    expect(await energyOf()).toBe(480)
  })
  it('is found by every name the original has, hides its twins, and answers to its barcode', async () => {
    const f = await catalogued({ name: 'Knusperecken', names: { en: 'Crispy corners' }, synonyms: ['knabberzeug'] })
    const twin = await catalogued({ name: 'Knusperecken', source: 'usda', barcode: null })
    const found = async (q: string) => (await ok('foods.search', { q, page: 1, pageSize: 20 })).items.map((x) => x.id)
    const mine = await correct(f, { name: f.name, barcode: null })
    for (const q of ['crispy corners', 'knabberzeug', 'knusperecken']) {
      expect(await found(q), q).toContain(mine.id)
      expect(await found(q), q).not.toContain(f.id)
    }
    expect(await found('knusperecken')).not.toContain(twin.id)
    expect(await ok('foods.barcode', { code: f.code })).toMatchObject({ food: { id: mine.id } })
    // the diary's English name is the original's, until it is given another
    const log = async () => (await ok('diary.add', { date: '2026-12-02', mealSlot: 'lunch', foodId: mine.id, amount: 10, unit: 'g', sourceKind: 'search' })).entry.name
    expect(await log()).toBe('Crispy corners')
    await ok('foods.update', { id: mine.id, name: 'Our corners', basisUnit: 'g', nutrients: { energy: 430 }, servings: [] })
    expect(await log()).toBe('Our corners')
    expect(await found('crispy corners')).toContain(mine.id)
  })
  it('takes what a phone still says of the original', async () => {
    const f = await catalogued()
    const mine = await correct(f)
    const { entry } = await ok('diary.add', { date: '2026-12-03', mealSlot: 'lunch', foodId: f.id, amount: 100, unit: 'g', sourceKind: 'search' })
    expect(entry).toMatchObject({ foodId: mine.id, nutrients: { energy: 400 } })
    await ok('pantry.put', { foodId: f.id })
    await ok('favourites.set', { foodId: f.id, on: true })
    await ok('foods.note', { foodId: f.id, note: 'Late' })
    expect((await ok('pantry.list')).items.map((i) => i.food?.id)).toContain(mine.id)
    expect((await ok('favourites.list')).items.map((i) => i.id)).toContain(mine.id)
    expect((await ok('favourites.list')).items.map((i) => i.id)).not.toContain(f.id)
    expect((await ok('foods.details', { id: mine.id })).note).toBe('Late')
    expect((await ok('foods.get', { id: f.id })).food.id).toBe(mine.id)
    // it is hers alone
    expect((await ok('foods.get', { id: f.id }, bob)).food.id).toBe(f.id)
    expect((await run(bob, 'foods.get', { id: mine.id })).status).toBe(404)
  })
  it('a food of one’s own is changed, not copied', async () => {
    const id = (await ok('foods.create', { name: 'Rusks', basisUnit: 'g', nutrients: { energy: 390 }, servings: [] })).food.id
    const r = await run(alice, 'foods.create', { name: 'Rusks', basisUnit: 'g', nutrients: { energy: 390 }, servings: [], copyOf: id })
    expect(r.status).toBe(400)
  })
})
