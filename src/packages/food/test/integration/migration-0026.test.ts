// Migration 0026 on a database shaped like a real one at 0025: catalogue foods with random ids, your
// own foods, and every kind of link between them. After it, the catalogue rows have their stable ids,
// your links point at them, and nothing was lost.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/db'

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url))
const CATALOGUE_FOODS = 2000
// Runs on PGlite; set FOOD_MIGRATION_TEST_URL to an empty Postgres database to run it there too.
const URL_ = process.env.FOOD_MIGRATION_TEST_URL ?? 'pglite:memory'

let db: Db
let close: () => Promise<void>
let before: string
let migrated = 0

async function rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  // PGlite answers { rows }, postgres.js the rows themselves
  const r = (await db.execute(q)) as unknown as { rows?: T[] } & T[]
  return r.rows ?? r
}
async function one<T>(q: ReturnType<typeof sql>): Promise<T> {
  const [r] = await rows<T>(q)
  if (r === undefined) throw new Error('no row')
  return r
}

beforeAll(async () => {
  // the migrations as they stood at 0025
  before = mkdtempSync(path.join(tmpdir(), 'food-0025-'))
  cpSync(MIGRATIONS, before, { recursive: true })
  rmSync(path.join(before, '0026_catalogue_schema.sql'))
  const journal = JSON.parse(readFileSync(path.join(before, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter((e) => e.tag < '0026')
  writeFileSync(path.join(before, 'meta/_journal.json'), JSON.stringify(journal))
  const h = await createDb(URL_, { migrate: true, migrations: before, max: 1 })
  db = h.db
  close = h.close

  const seed = `
    INSERT INTO users (id, email, display_name, settings) VALUES
      ('00000000-0000-4000-8000-000000000001', 'fred@example.test', 'Fred', '{"mealSlots":[]}');
    INSERT INTO import_runs (source, status) VALUES ('usda', 'done');
    -- the general data, with the random ids it has today
    INSERT INTO foods (id, source, source_id, name, basis_unit, nutrients, license, attribution, search_text, import_run_id)
      SELECT gen_random_uuid(), 'usda', g::text, 'Food ' || g, 'g', '{"energy":100}', 'CC0-1.0', 'USDA', 'food ' || g, 1
      FROM generate_series(1, ${CATALOGUE_FOODS}) g;
    INSERT INTO foods (id, source, source_id, name, basis_unit, nutrients, license, attribution, search_text, barcode)
      VALUES ('00000000-0000-4000-8000-0000000000f1', 'off', '3017620422003', 'Hazelnut spread', 'g', '{"energy":539}', 'ODbL-1.0', 'Open Food Facts', 'hazelnut spread', '3017620422003');
    INSERT INTO food_barcodes (barcode, food_id) VALUES ('3017620422003', '00000000-0000-4000-8000-0000000000f1'), ('03017620422003', '00000000-0000-4000-8000-0000000000f1');
    -- your own food, a copy of it marked as its duplicate
    INSERT INTO foods (id, source, source_id, name, basis_unit, nutrients, license, attribution, search_text, created_by, barcode, duplicate_of)
      VALUES ('00000000-0000-4000-8000-0000000000e1', 'user', 'mine-1', 'My spread', 'g', '{"energy":520}', 'own', 'you', 'my spread',
              '00000000-0000-4000-8000-000000000001', '4006381333931', '00000000-0000-4000-8000-0000000000f1');
    INSERT INTO food_barcodes (barcode, food_id) VALUES ('4006381333931', '00000000-0000-4000-8000-0000000000e1');
    INSERT INTO favourite_foods (user_id, food_id) VALUES
      ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000f1'),
      ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000e1');
    INSERT INTO user_servings (user_id, food_id, label, quantity, unit) VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000f1', 'spoon', 15, 'g');
    INSERT INTO diary_entries (user_id, date, meal_slot, food_id, source_kind, name, amount, unit, nutrients, snapshot)
      SELECT '00000000-0000-4000-8000-000000000001', '2026-12-01', 'breakfast', id, 'search', name, 50, 'g', '{"energy":270}',
             jsonb_build_object('foodId', id, 'source', source, 'sourceId', source_id, 'name', name)
      FROM foods WHERE source IN ('off', 'user') OR source_id IN ('1', '2');
    INSERT INTO diary_entries (user_id, date, meal_slot, food_id, source_kind, name, amount, unit, nutrients, snapshot)
      VALUES ('00000000-0000-4000-8000-000000000001', '2026-12-01', 'lunch', NULL, 'custom', 'Quick entry', 1, 'serving', '{"energy":300}', '{"foodId":null,"name":"Quick entry"}');
    INSERT INTO recipes (id, user_id, name) VALUES ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'Toast');
    INSERT INTO recipe_ingredients (recipe_id, food_id, amount, unit, snapshot) VALUES
      ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000f1', 20, 'g', '{"foodId":"00000000-0000-4000-8000-0000000000f1","name":"Hazelnut spread"}'),
      ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000e1', 20, 'g', '{"foodId":"00000000-0000-4000-8000-0000000000e1","name":"My spread"}');
    INSERT INTO saved_meals (user_id, name, items) VALUES ('00000000-0000-4000-8000-000000000001', 'Breakfast', '[
      {"foodId":"00000000-0000-4000-8000-0000000000f1","recipeId":null,"name":"Hazelnut spread","amount":20,"unit":"g","snapshot":{"foodId":"00000000-0000-4000-8000-0000000000f1","name":"Hazelnut spread"}},
      {"foodId":null,"recipeId":"00000000-0000-4000-8000-0000000000a1","name":"Toast","amount":1,"unit":"serving","snapshot":{"foodId":null,"name":"Toast"}},
      {"foodId":"00000000-0000-4000-8000-0000000000e1","recipeId":null,"name":"My spread","amount":20,"unit":"g","snapshot":{"foodId":"00000000-0000-4000-8000-0000000000e1","name":"My spread"}}
    ]');
    INSERT INTO saved_meals (user_id, name, items) VALUES ('00000000-0000-4000-8000-000000000001', 'Empty', '[]');
    INSERT INTO supplements (id, owner_id, source, source_id, name, license, attribution, search_text) VALUES
      ('00000000-0000-4000-8000-0000000000d1', NULL, 'dsld', '21441', 'Creatine', 'US-PD', 'NIH ODS DSLD', 'creatine'),
      ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-000000000001', 'user', 'mine-s1', 'My magnesium', 'own', 'you', 'my magnesium');
    INSERT INTO supplement_ingredients (supplement_id, name, amount, unit, amount_basis) VALUES
      ('00000000-0000-4000-8000-0000000000d1', 'Creatine monohydrate', 5, 'g', 'ingredient'),
      ('00000000-0000-4000-8000-0000000000d2', 'Magnesium', 200, 'mg', 'nutrient');
    INSERT INTO user_supplements (user_id, supplement_id) VALUES
      ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000d1'),
      ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000d2');
    INSERT INTO supplement_intakes (user_id, supplement_id, date, servings, nutrients, snapshot) VALUES
      ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000d1', '2026-12-01', 1, '{}', '{"supplementId":"00000000-0000-4000-8000-0000000000d1","name":"Creatine"}');
  `
  for (const stmt of seed.split(/;\n/)) if (stmt.replace(/--.*$/gm, '').trim()) await db.execute(sql.raw(stmt))

  const t = performance.now()
  const { migrate } = URL_.startsWith('pglite:') ? await import('drizzle-orm/pglite/migrator') : await import('drizzle-orm/postgres-js/migrator')
  await migrate(db as never, { migrationsFolder: MIGRATIONS })
  migrated = performance.now() - t
}, 120_000)

afterAll(async () => {
  await close()
  rmSync(before, { recursive: true, force: true })
})

const OFF = sql`food_catalogue.stable_id('off', '3017620422003')`
const DSLD = sql`food_catalogue.stable_id('dsld', '21441')`
const OWN_FOOD = '00000000-0000-4000-8000-0000000000e1'
const OWN_SUPP = '00000000-0000-4000-8000-0000000000d2'

describe('migration 0026', () => {
  it('moves every row to its side, catalogue rows under their stable ids', async () => {
    console.log(`migration 0026 on ${CATALOGUE_FOODS + 2} foods (${URL_.split(':')[0]}): ${Math.round(migrated)} ms`)
    expect(
      await one(sql`SELECT
        (SELECT count(*)::int FROM food_catalogue.foods) AS cat_foods,
        (SELECT count(*)::int FROM food_catalogue.foods WHERE id <> food_catalogue.stable_id(source, source_id)) AS unstable,
        (SELECT count(*)::int FROM nutrition.own_foods) AS own_foods,
        (SELECT count(*)::int FROM food_catalogue.food_barcodes) AS cat_codes,
        (SELECT count(*)::int FROM nutrition.own_food_barcodes) AS own_codes,
        (SELECT count(*)::int FROM food_catalogue.supplements) AS cat_supps,
        (SELECT count(*)::int FROM nutrition.own_supplements) AS own_supps,
        (SELECT count(*)::int FROM food_catalogue.supplement_ingredients) AS cat_ings,
        (SELECT count(*)::int FROM nutrition.own_supplement_ingredients) AS own_ings,
        (SELECT count(*)::int FROM food_catalogue.import_runs) AS runs,
        (SELECT to_regclass('nutrition.import_runs') IS NULL) AS runs_moved`),
    ).toEqual({ cat_foods: CATALOGUE_FOODS + 1, unstable: 0, own_foods: 1, cat_codes: 2, own_codes: 1, cat_supps: 1, own_supps: 1, cat_ings: 1, own_ings: 1, runs: 1, runs_moved: true })
    // your own rows keep the ids they had
    expect(await one(sql`SELECT id::text FROM nutrition.own_foods`)).toEqual({ id: OWN_FOOD })
    expect(await one(sql`SELECT id::text FROM nutrition.own_supplements`)).toEqual({ id: OWN_SUPP })
  })

  it('points every link of yours at the stable ids', async () => {
    expect(
      await one(sql`SELECT
        (SELECT count(*)::int FROM nutrition.diary_entries d JOIN nutrition.foods f ON f.id = d.food_id) AS diary_linked,
        (SELECT count(*)::int FROM nutrition.diary_entries WHERE food_id IS NOT NULL AND snapshot->>'foodId' <> food_id::text) AS diary_snap_off,
        (SELECT count(*)::int FROM nutrition.diary_entries WHERE food_id IS NULL) AS diary_unlinked,
        (SELECT count(*)::int FROM nutrition.recipe_ingredients r JOIN nutrition.foods f ON f.id = r.food_id AND f.id::text = r.snapshot->>'foodId') AS recipe_linked`),
    ).toEqual({ diary_linked: 4, diary_snap_off: 0, diary_unlinked: 1, recipe_linked: 2 })
    const r = await one<Record<string, unknown>>(sql`SELECT ${OFF}::text AS off, ${DSLD}::text AS dsld,
      (SELECT array_agg(food_id::text ORDER BY food_id::text = ${OWN_FOOD}) FROM nutrition.favourite_foods) AS favs,
      (SELECT food_id::text FROM nutrition.user_servings) AS serving,
      (SELECT supplement_id::text FROM nutrition.user_supplements WHERE supplement_id <> ${OWN_SUPP}) AS stack,
      (SELECT supplement_id::text FROM nutrition.supplement_intakes) AS intake,
      (SELECT snapshot->>'supplementId' FROM nutrition.supplement_intakes) AS intake_snap,
      (SELECT duplicate_of::text FROM nutrition.own_foods) AS dup`)
    expect(r.favs).toEqual([r.off, OWN_FOOD])
    expect(r.serving).toBe(r.off)
    expect(r.dup).toBe(r.off)
    expect([r.stack, r.intake, r.intake_snap]).toEqual([r.dsld, r.dsld, r.dsld])
  })

  it('rewrites the food ids inside saved meals and leaves the rest of each item alone', async () => {
    const { off } = await one<{ off: string }>(sql`SELECT ${OFF}::text AS off`)
    const meals = await rows<{ name: string; items: { foodId: string | null; recipeId: string | null; snapshot: { foodId: string | null } }[] }>(sql`SELECT name, items FROM nutrition.saved_meals ORDER BY name`)
    expect(meals.find((m) => m.name === 'Breakfast')?.items.map((i) => [i.foodId, i.snapshot.foodId, i.recipeId])).toEqual([
      [off, off, null],
      [null, null, '00000000-0000-4000-8000-0000000000a1'],
      [OWN_FOOD, OWN_FOOD, null],
    ])
    expect(meals.find((m) => m.name === 'Empty')?.items).toEqual([])
  })

  it('routes new rows: an import gets its stable id, your own food stays yours', async () => {
    await db.execute(sql`INSERT INTO nutrition.foods (source, source_id, name, basis_unit, nutrients, license, attribution, search_text)
      VALUES ('cnf', '42', 'Bannock', 'g', '{}', 'OGL-CA', 'Health Canada', 'bannock')`)
    expect(await one(sql`SELECT (id = food_catalogue.stable_id('cnf', '42')) AS stable FROM food_catalogue.foods WHERE source = 'cnf'`)).toEqual({ stable: true })
    await db.execute(sql`INSERT INTO nutrition.foods (source, source_id, name, basis_unit, nutrients, license, attribution, search_text)
      VALUES ('user', 'mine-2', 'Mine too', 'g', '{}', 'own', 'you', 'mine too')`)
    expect(await one(sql`SELECT count(*)::int AS n FROM nutrition.own_foods`)).toEqual({ n: 2 })
  })
})
