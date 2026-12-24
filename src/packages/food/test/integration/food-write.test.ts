// A food written by a token (ops 'foods.write'): shown first, saved only as it was shown, only this person's to
// change, and never with a value nobody gave.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import type { FoodOp } from '@forklift/contract/food/ops'
import type { WrittenFood } from '@forklift/contract/food/types'
import { foods } from '@/db/schema'
import { ask as askAs, exportedJson, freshDb, run, signUp, type Person } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let ann: Person
let ben: Person
let beans: string
const D = '2026-12-01'
beforeAll(async () => { h = await freshDb() })
afterAll(() => h.close())
let n = 0
beforeEach(async () => {
  ann = await signUp('ann')
  ben = await signUp('ben')
  const [f] = await h.db.insert(foods).values({
    source: 'usda', sourceId: `beans${++n}`, name: 'Black beans', basisUnit: 'g', nutrients: { energy: 100, protein: 7, iron: 2.1, vitamin_c: 3 },
    servings: [{ id: 's', label: 'can', quantity: 240, unit: 'g' }], packageQuantity: 400, packageUnit: 'g', license: 'CC0-1.0', attribution: 'USDA', searchText: 'black beans',
  }).returning()
  beans = f.id
})

const ask = <K extends FoodOp>(op: K, input: object = {}, who = ann) => askAs(who, op, input)
interface Answer { status: number; json: WrittenFood & { error?: { code: string; message: string } } }
const write = (input: object, who = ann): Promise<Answer> => run(who, 'foods.write', input)
const shown = async (input: object, who = ann) => {
  const r = await write({ ...input, dryRun: true }, who)
  expect(r.status, JSON.stringify(r.json)).toBe(200)
  return r.json
}
const saved = async (input: object, who = ann) => {
  const r = await write({ ...input, digest: (await shown(input, who)).digest }, who)
  expect(r.status, JSON.stringify(r.json)).toBe(200)
  return r.json
}
const refused = async (input: object, who = ann) => {
  const r = await write({ ...input, dryRun: true }, who)
  return [r.status, r.json.error?.code]
}
const per = (amount: number, nutrients: object, unit = 'g') => ({ amount, unit, nutrients })
const granola = (over: object = {}) => ({ what: 'food', name: 'Granola', values: per(100, { energy: 450, protein: 10, carbohydrate: 60, fat: 18 }), ...over })
const everything = async (who = ann) => {
  const { exportedAt: _, ...rest } = await exportedJson(who)
  return rest
}

describe('a new food', () => {
  it('is shown, then saved as it was shown, once', async () => {
    const before = await everything()
    const input = granola({ brand: 'Mill', servings: [{ label: 'bowl', quantity: 45, unit: 'g' }], packageQuantity: 500 })
    const { digest, food, used } = await shown(input)
    expect([food.name, food.createdBy, used]).toEqual(['Granola', ann.id, []])
    expect(await everything()).toEqual(before)
    expect((await write(input)).status).toBe(400) // no digest
    expect((await write({ ...input, name: 'Muesli', digest })).status).toBe(409)
    const first = await write({ ...input, digest, key: 'k' })
    const again = await write({ ...input, digest, key: 'k' })
    expect(again.json.food.id).toBe(first.json.food.id)
    expect((await ask('foods.search', { q: 'granola', mine: true })).items.map((f) => f.name)).toEqual(['Granola'])
  })

  it('works the values out per 100, and what nobody gave stays unknown', async () => {
    const { food } = await saved(granola({ values: per(30, { energy: 120, protein: 3, fat: 0, sugars: null }) }))
    expect(food.nutrients).toEqual({ energy: 400, protein: 10, fat: 0 })
    expect(await refused(granola({ values: per(100, { protein: 3 }) }))).toEqual([400, 'energy_required'])
    expect(await refused(granola({ values: per(100, { energy: 3, magic: 1 }) }))).toEqual([400, 'invalid_input'])
  })

  it('refuses what no food has in 100 g, and names what is odd', async () => {
    const values = (nutrients: object, unit = 'g') => granola({ name: `Odd ${++n}`, values: per(100, nutrients, unit) })
    expect(await refused(values({ energy: 1880 }))).toEqual([422, 'implausible']) // kJ
    expect(await refused(values({ energy: 800, carbohydrate: 90, protein: 30, fat: 20 }))).toEqual([422, 'implausible']) // a whole pack
    expect(await refused(granola({ values: per(30, { energy: 450 }) }))).toEqual([422, 'implausible']) // per 100 g, said to be per 30 g
    expect(await refused(granola({ values: per(1, { energy: 4, sodium: 100000 }) }))).toEqual([422, 'implausible'])
    expect(await refused(values({ energy: 400, sugars: 300 }))).toEqual([422, 'implausible'])
    expect(await refused(granola({ values: per(10, { energy: 40, sodium: 100000 }, 'ml') }))).toEqual([422, 'implausible'])
    const checks = async (nutrients: object, unit?: string) => (await shown(values(nutrients, unit))).checks
    expect(await checks({ energy: 264, protein: 11, carbohydrate: 4, fat: 0.2 })).toEqual(['energy_looks_like_kj'])
    expect(await checks({ energy: 50, protein: 20, carbohydrate: 50, fat: 10 })).toEqual(['energy_inconsistent'])
    expect(await checks({ energy: 200, fat: 5, saturated_fat: 9 })).toEqual(['parts_over'])
    expect(await checks({ energy: 430, carbohydrate: 115 }, 'ml')).toEqual(['implausible']) // honey: true, and worth a look
    expect(await checks({ energy: 63, protein: 11, carbohydrate: 4, fat: 0.2 })).toEqual([])
  })

  it('says which foods look the same', async () => {
    const { food } = await saved(granola({ name: 'Crunchy oats' }), ben)
    expect((await shown(granola({ name: 'Crunchy oats' }))).alike.map((f) => f.id)).toEqual([food.id])
  })
})

describe('a correction', () => {
  it('makes a version of one’s own, says what it does to recipes and saved meals, and changes no day', async () => {
    const portion = { foodId: beans, amount: 200, unit: 'g' }
    const { recipe } = await ask('recipes.create', { name: 'Chili', servings: 2, ingredients: [portion] })
    const { entry } = await ask('diary.add', { date: D, mealSlot: 'lunch', ...portion })
    const { meal } = await ask('savedMeals.create', { name: 'Beans', entryIds: [entry.id] })
    await ask('recipes.create', { name: 'Ben’s own', servings: 1, ingredients: [portion] }, ben)

    const input = { what: 'food', id: beans, values: per(50, { energy: 60, fibre: 4, iron: null }) }
    const w = await shown(input)
    expect(w.before).toMatchObject({ id: beans, copyOf: null })
    expect(w.food).toMatchObject({ name: 'Black beans', copyOf: beans, packageQuantity: 400, servings: [{ label: 'can', quantity: 240 }] })
    expect(w.food.nutrients).toEqual({ energy: 120, protein: 7, fibre: 8, vitamin_c: 3 })
    expect(w.used.map((u) => [u.kind, u.name, u.before.nutrients.energy, u.after.nutrients.energy])).toEqual([['recipe', 'Chili', 100, 120], ['savedMeal', 'Beans', 200, 240]])
    const energy = async () => (await ask('recipes.get', { id: recipe.id })).recipe.nutrition.perServing.energy
    expect(await energy()).toBe(100)

    const { food } = await saved(input)
    expect(await energy()).toBe(120)
    expect((await ask('savedMeals.list')).items.find((m) => m.id === meal.id)?.totals.totals.energy).toBe(240)
    expect((await ask('diary.day', { date: D })).totals.food.totals.energy).toBe(200)
    // the catalogue's stays as it was, and so does everything of the other account
    expect((await ask('foods.get', { id: beans }, ben)).food.nutrients.energy).toBe(100)
    expect((await run(ben, 'foods.get', { id: food.id })).status).toBe(404)
    // a second one, by either id, changes that version
    expect((await saved({ what: 'food', id: beans, name: 'Beans, black' })).food).toMatchObject({ id: food.id, name: 'Beans, black', nutrients: food.nutrients })
  })

  it('is refused when the food or a recipe with it changed since', async () => {
    const input = { what: 'food', id: beans, name: 'Beans' }
    const first = await shown(input)
    await ask('recipes.create', { name: 'New', servings: 1, ingredients: [{ foodId: beans, amount: 100, unit: 'g' }] })
    expect((await write({ ...input, digest: first.digest })).status).toBe(409)
    const second = await shown(input)
    await ask('foods.create', { name: 'Mine', basisUnit: 'g', nutrients: { energy: 90 }, servings: [], copyOf: beans })
    expect((await write({ ...input, digest: second.digest })).status).toBe(409)
  })

  it('that changes nothing is refused, and makes no version', async () => {
    expect(await refused({ what: 'food', id: beans })).toEqual([422, 'no_change'])
    expect(await refused({ what: 'food', id: beans, name: 'Black beans', values: per(50, { energy: 50 }) })).toEqual([422, 'no_change'])
    expect((await ask('foods.get', { id: beans })).food.copyOf).toBeNull()
  })

  it('goes by the food as it is once it is held, not as it was a moment before', async () => {
    const { food } = await saved(granola({ name: 'Raced' }))
    const input = { what: 'food', id: food.id, brand: 'Mill' }
    const { digest } = await shown(input)
    // the app's edit lands just before the row is held (on the same connection: PGlite has one)
    const { PgSelectBase } = await import('drizzle-orm/pg-core')
    const held = vi.spyOn(PgSelectBase.prototype, 'for').mockImplementationOnce(async function (this: { session: { execute: (q: unknown) => Promise<unknown> } }) {
      await this.session.execute(sql`update nutrition.foods set nutrients = '{"energy": 222}', updated_at = now() + interval '1 second' where id = ${food.id}`)
      return this
    } as never)
    expect((await write({ ...input, digest })).status).toBe(409)
    expect(held).toHaveBeenCalled()
    held.mockRestore()
  })

  it('says when a sum in a recipe is only a lower bound after it', async () => {
    const other = (await saved(granola({ name: 'Iron oats', values: per(100, { energy: 350, iron: 0.3 }) }))).food
    await ask('recipes.create', { name: 'Mix', servings: 1, ingredients: [beans, other.id].map((foodId) => ({ foodId, amount: 100, unit: 'g' })) })
    const [use] = (await shown({ what: 'food', id: beans, values: per(100, { iron: null }) })).used
    expect([use.before.flags.iron, use.after.flags.iron]).toEqual(['calculated', 'partial'])
  })

  it('keeps every portion of the food', async () => {
    const servings = Array.from({ length: 13 }, (_, i) => ({ id: `m${i}`, label: `size ${i}`, quantity: 10 + i, unit: 'g' as const }))
    await h.db.update(foods).set({ servings }).where(eq(foods.id, beans))
    expect((await shown({ what: 'food', id: beans, brand: 'Can Co' })).food.servings).toEqual(servings)
  })

  it('from g to ml keeps only the values that are given', async () => {
    const w = await shown({ what: 'food', id: beans, values: per(100, { energy: 80 }, 'ml') })
    expect(w.food).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 80 }, packageQuantity: null })
    expect(w.food.nutrients).toEqual({ energy: 80 })
  })

  it('of a food with values per serving needs those values', async () => {
    const [bar] = await h.db.insert(foods).values({ source: 'off', sourceId: `bar${++n}`, name: 'Bar', basisUnit: 'serving', nutrients: { energy: 200 }, servings: [{ id: 's', label: 'bar', quantity: 1, unit: 'serving' }], license: 'ODbL-1.0', attribution: 'OFF', searchText: 'bar' }).returning()
    expect(await refused({ what: 'food', id: bar.id, name: 'Oat bar' })).toEqual([422, 'per_serving'])
    expect((await shown({ what: 'food', id: bar.id, values: per(40, { energy: 200 }) })).food).toMatchObject({ basisUnit: 'g', nutrients: { energy: 500 }, servings: [] })
  })

  it('changes a food one added for everybody, and never one another account added', async () => {
    const { food } = await saved(granola({ name: 'Ann’s granola' }))
    expect((await saved({ what: 'food', id: food.id, brand: 'Mill' })).food).toMatchObject({ id: food.id, brand: 'Mill', copyOf: null })
    const before = await everything()
    expect(await refused({ what: 'food', id: food.id, name: 'Hacked' }, ben)).toEqual([404, 'not_found'])
    const { food: version } = await saved({ what: 'food', id: beans, name: 'Secret beans' })
    const after = await everything()
    for (const input of [{ what: 'food', id: version.id, name: 'X' }, { what: 'portion', foodId: version.id, label: 'x', quantity: 1, unit: 'g' }, { what: 'volume', foodId: version.id, amount: 1, unit: 'cup', grams: 200 }]) {
      const r = await write({ ...input, dryRun: true }, ben)
      expect(r.status).toBe(404)
      expect(JSON.stringify(r.json)).not.toContain('Secret')
    }
    expect(await everything()).toEqual(after)
    expect(after).not.toEqual(before)
  })
})

describe('a portion and a weight', () => {
  it('are this person’s own, with what they were before', async () => {
    const scoop = (quantity: number, unit = 'g') => ({ what: 'portion', foodId: beans, label: 'my scoop', quantity, unit })
    expect((await saved(scoop(30))).portion).toMatchObject({ now: { label: 'my scoop', quantity: 30 }, before: null, nutrients: { energy: 30 } })
    expect((await shown(scoop(40))).portion).toMatchObject({ now: { quantity: 40 }, before: { quantity: 30 } })
    expect((await ask('servings.list')).items).toMatchObject([{ quantity: 30 }])
    expect((await ask('servings.list', {}, ben)).items).toEqual([])
    // ben's portion of the same name is his own, and shows nothing of ann's
    expect((await shown(scoop(50), ben)).portion?.before).toBeNull()
    expect(await refused(scoop(30, 'ml'))).toEqual([400, 'unit_mismatch'])
  })

  it('a portion there already can get another size when there are ten', async () => {
    for (let i = 0; i < 10; i++) await ask('servings.add', { foodId: beans, label: `p${i}`, quantity: 10, unit: 'g' })
    const again = (label: string) => ({ what: 'portion', foodId: beans, label, quantity: 20, unit: 'g' })
    expect((await shown(again('p3'))).portion?.before?.quantity).toBe(10)
    expect(await refused(again('p10'))).toEqual([409, 'too_many'])
  })

  it('a weight makes ml work, and shows what it does to a recipe that counts in cups', async () => {
    const cup = (grams: number) => ({ what: 'volume', foodId: beans, amount: 1, unit: 'cup', grams })
    expect((await saved(cup(172))).volume).toMatchObject({ before: null, nutrients: { energy: 172 } })
    await ask('recipes.create', { name: 'Chili', servings: 1, ingredients: [{ foodId: beans, amount: 1, unit: 'cup' }] })
    const w = await shown(cup(200))
    expect(w.volume?.before).toBeCloseTo(172 / 236.588)
    expect([w.used[0]?.before.nutrients.energy, w.used[0]?.after.nutrients.energy].map((e) => Math.round(e ?? 0))).toEqual([172, 200])
    expect(await refused(cup(2000))).toEqual([422, 'implausible_weight'])
    expect((await ask('volumeWeights.list')).items).toMatchObject([{ grams: 172 }])
    expect((await ask('volumeWeights.list', {}, ben)).items).toEqual([])
    // a scoop in ml works now
    expect((await shown({ what: 'portion', foodId: beans, label: 'ladle', quantity: 100, unit: 'ml' })).portion?.nutrients.energy).toBeCloseTo(72.7, 1)
  })
})
