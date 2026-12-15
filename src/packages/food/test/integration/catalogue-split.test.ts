// The general food data lives in food_catalogue, your own in nutrition (#253, migration 0026), and a
// catalogue row's id comes from (source, source_id), so your links survive the catalogue being wiped
// and loaded again.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedCatalogue } from '@/jobs/import/seed-catalogue'
import { freshDb, type Person, run, signUp } from '../helpers'

const SEED = fileURLToPath(new URL('../../../../../catalogue/foods', import.meta.url))
const quiet = () => {}

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await seedCatalogue(h.db, SEED, quiet)
})
afterAll(async () => h.close())

async function rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  const r = (await h.db.execute(q)) as unknown as { rows: T[] }
  return r.rows
}
async function one<T>(q: ReturnType<typeof sql>): Promise<T> {
  const [r] = await rows<T>(q)
  if (r === undefined) throw new Error('no row')
  return r
}
/** What an operation answered, typed as the test reads it. */
async function answer<T>(who: Person, op: Parameters<typeof run>[1], input?: unknown): Promise<T> {
  const r = await run(who, op, input)
  return r.json as T
}
type Id = { id: string }

/** RFC 4122 version 3 (MD5) UUID of "source:sourceId", as food_catalogue.stable_id makes it. */
function stableId(source: string, sourceId: string): string {
  const b = createHash('md5').update(Buffer.from('6f0c6b0e3a8b4d1f9c2e5a7b8d9e0f12', 'hex')).update(`${source}:${sourceId}`, 'utf8').digest()
  b.writeUInt8((b.readUInt8(6) & 0x0f) | 0x30, 6)
  b.writeUInt8((b.readUInt8(8) & 0x3f) | 0x80, 8)
  const x = b.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

describe('the food catalogue schema', () => {
  it('gives a catalogue row the stable id of its source and source id', async () => {
    type Row = { id: string; source: string; source_id: string }
    const f = await one<Row>(sql`SELECT id, source, source_id FROM food_catalogue.foods LIMIT 1`)
    expect(f.id).toBe(stableId(f.source, f.source_id))
    const s = await one<Row>(sql`SELECT id, source, source_id FROM food_catalogue.supplements LIMIT 1`)
    expect(s.id).toBe(stableId(s.source, s.source_id))
    for (const [a, b] of [['usda', '170567'], ['off', '3017620422003'], ['csv', 'Müesli: Bircher']] as const) {
      const r = await one<Id>(sql`SELECT food_catalogue.stable_id(${a}, ${b}) AS id`)
      expect(r.id).toBe(stableId(a, b))
    }
  })

  it('keeps your own foods and supplements in nutrition, and the general data out of it', async () => {
    const own = (await answer<{ food: Id }>(alice, 'foods.create', { name: 'My granola', barcode: '4006381333931', basisUnit: 'g', nutrients: { energy: 450 }, servings: [] })).food
    const sup = (await answer<{ supplement: Id }>(alice, 'supplements.create', { name: 'My powder', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [{ name: 'Creatine', amount: 5, unit: 'g', amountBasis: 'ingredient' }] })).supplement
    const where = (table: string, id: string) =>
      one<{ schema: string; rel: string }>(sql`SELECT n.nspname AS schema, c.relname AS rel FROM ${sql.raw(table)} t JOIN pg_class c ON c.oid = t.tableoid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.id = ${id}`)
    expect(await where('nutrition.foods', own.id)).toEqual({ schema: 'nutrition', rel: 'own_foods' })
    expect(await where('nutrition.supplements', sup.id)).toEqual({ schema: 'nutrition', rel: 'own_supplements' })
    const counts = await one<{ mine: number; general: number; codes: number; ings: number }>(sql`SELECT
      (SELECT count(*)::int FROM nutrition.own_foods WHERE source <> 'user') AS mine,
      (SELECT count(*)::int FROM food_catalogue.foods WHERE source = 'user') AS general,
      (SELECT count(*)::int FROM nutrition.own_food_barcodes WHERE food_id = ${own.id}) AS codes,
      (SELECT count(*)::int FROM nutrition.own_supplement_ingredients WHERE supplement_id = ${sup.id}) AS ings`)
    expect([counts.mine, counts.general, counts.ings]).toEqual([0, 0, 1])
    expect(counts.codes).toBeGreaterThan(0)
  })

  it('keeps every link of yours when the catalogue is wiped and loaded again', async () => {
    const foodId = (await one<Id>(sql`SELECT id FROM food_catalogue.foods WHERE source = 'usda' ORDER BY source_id LIMIT 1`)).id
    const supplementId = (await one<Id>(sql`SELECT id FROM food_catalogue.supplements WHERE source = 'dsld' ORDER BY source_id LIMIT 1`)).id
    const date = '2026-12-01'
    await run(alice, 'favourites.set', { foodId, on: true })
    await run(alice, 'servings.add', { foodId, label: 'my bowl', quantity: 60, unit: 'g' })
    expect((await run(alice, 'diary.add', { date, mealSlot: 'breakfast', foodId, amount: 50, unit: 'g', sourceKind: 'search' })).status).toBe(200)
    const recipeId = (await answer<{ recipe: Id }>(alice, 'recipes.create', { name: 'Bowl', servings: 1, ingredients: [{ foodId, amount: 100, unit: 'g' }] })).recipe.id
    expect((await run(alice, 'stack.add', { supplementId, schedule: { times: ['08:00'], days: [], servings: 1 } })).status).toBe(200)
    expect((await run(alice, 'intakes.take', { supplementId, servings: 1, date })).status).toBe(200)

    await h.db.execute(sql`DELETE FROM food_catalogue.foods`)
    await h.db.execute(sql`DELETE FROM food_catalogue.supplements`)
    await h.db.execute(sql`DELETE FROM food_catalogue.import_runs`)
    // with the catalogue gone, your lists still answer (without it) and your diary keeps its numbers
    type Items<T> = { items: T[] }
    expect((await answer<Items<Id>>(alice, 'favourites.list')).items).toEqual([])
    expect((await run(alice, 'stack.list', { date })).status).toBe(200)
    const day = await answer<{ meals: { id: string; entries: unknown[] }[] }>(alice, 'diary.day', { date })
    expect(day.meals.find((m) => m.id === 'breakfast')?.entries).toHaveLength(1)

    await seedCatalogue(h.db, SEED, quiet)
    expect((await run(alice, 'foods.get', { id: foodId })).status).toBe(200)
    expect((await answer<Items<Id>>(alice, 'favourites.list')).items.map((f) => f.id)).toEqual([foodId])
    expect((await answer<Items<{ label: string }>>(alice, 'servings.list', { foodId })).items.map((s) => s.label)).toEqual(['my bowl'])
    const { recipe } = await answer<{ recipe: { ingredients: { foodId: string }[] } }>(alice, 'recipes.get', { id: recipeId })
    expect(recipe.ingredients.map((i) => i.foodId)).toEqual([foodId])
    const stack = await answer<Items<{ supplement: Id }>>(alice, 'stack.list', { date })
    expect(stack.items.map((s) => s.supplement.id)).toEqual([supplementId])
    const diary = await one<{ n: number }>(sql`SELECT count(*)::int AS n FROM nutrition.diary_entries d JOIN nutrition.foods f ON f.id = d.food_id WHERE d.food_id = ${foodId}`)
    expect(diary.n).toBe(1)
  })

  it('deleting your own food or supplement removes what pointed at it, as the foreign keys did', async () => {
    const { id } = (await answer<{ food: Id }>(alice, 'foods.create', { name: 'Gone soon', basisUnit: 'g', nutrients: { energy: 100 }, servings: [] })).food
    await run(alice, 'favourites.set', { foodId: id, on: true })
    await run(alice, 'servings.add', { foodId: id, label: 'cup', quantity: 30, unit: 'g' })
    await run(alice, 'diary.add', { date: '2026-12-02', mealSlot: 'lunch', foodId: id, amount: 10, unit: 'g', sourceKind: 'search' })
    expect((await run(alice, 'foods.remove', { id })).status).toBe(200)
    const left = await one<{ fav: number; srv: number; diary: number; kept: number }>(sql`SELECT
      (SELECT count(*)::int FROM nutrition.favourite_foods WHERE food_id = ${id}) AS fav,
      (SELECT count(*)::int FROM nutrition.user_servings WHERE food_id = ${id}) AS srv,
      (SELECT count(*)::int FROM nutrition.diary_entries WHERE food_id = ${id}) AS diary,
      (SELECT count(*)::int FROM nutrition.diary_entries WHERE name = 'Gone soon') AS kept`)
    expect(left).toEqual({ fav: 0, srv: 0, diary: 0, kept: 1 })

    const sup = (await answer<{ supplement: Id }>(alice, 'supplements.create', { name: 'Gone powder', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [] })).supplement
    await run(alice, 'stack.add', { supplementId: sup.id, schedule: { times: ['08:00'], days: [], servings: 1 } })
    await run(alice, 'intakes.take', { supplementId: sup.id, servings: 1, date: '2026-12-02' })
    expect((await run(alice, 'supplements.remove', { id: sup.id })).status).toBe(200)
    const s = await one<{ stack: number; intakes: number; kept: number }>(sql`SELECT
      (SELECT count(*)::int FROM nutrition.user_supplements WHERE supplement_id = ${sup.id}) AS stack,
      (SELECT count(*)::int FROM nutrition.supplement_intakes WHERE supplement_id = ${sup.id}) AS intakes,
      (SELECT count(*)::int FROM nutrition.supplement_intakes WHERE snapshot->>'name' = 'Gone powder') AS kept`)
    expect(s).toEqual({ stack: 0, intakes: 0, kept: 1 })
  })
})
