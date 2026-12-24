// Migration 0029 on a database that still has rows in the tables it drops, and diary entries and weights
// that point at them: the entries stay, whole, without the two columns.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDb, type Db } from '@/db'

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url))
// Runs on PGlite; set FOOD_MIGRATION_TEST_URL to an empty Postgres database to run it there too.
const URL_ = process.env.FOOD_MIGRATION_TEST_URL ?? 'pglite:memory'
const U = '00000000-0000-4000-8000-000000000001'
const IMPORT = '00000000-0000-4000-8000-0000000000b1'
const TOKEN = '00000000-0000-4000-8000-0000000000c1'
const RETIRED = ['ai_analyses', 'api_tokens', 'app_config', 'invites', 'opengym_links', 'pair_codes', 'push_subscriptions', 'sessions', 'user_imports']

let db: Db
let close: () => Promise<void>
let before: string
let kept: unknown[]
let tablesBefore: string[]

async function rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  // PGlite answers { rows }, postgres.js the rows themselves
  const r = (await db.execute(q)) as unknown as { rows?: T[] } & T[]
  return r.rows ?? r
}
const tables = async () => (await rows<{ t: string }>(sql`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'nutrition' ORDER BY 1`)).map((r) => r.t)
const entries = () => rows(sql`SELECT to_jsonb(d) - 'import_id' - 'ai_analysis_id' AS row FROM nutrition.diary_entries d ORDER BY name`)

beforeAll(async () => {
  // the migrations as they stood at 0028
  before = mkdtempSync(path.join(tmpdir(), 'food-0028-'))
  cpSync(MIGRATIONS, before, { recursive: true })
  const journal = JSON.parse(readFileSync(path.join(before, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter((e) => e.tag < '0029')
  writeFileSync(path.join(before, 'meta/_journal.json'), JSON.stringify(journal))
  const h = await createDb(URL_, { migrate: true, migrations: before, max: 1 })
  db = h.db
  close = h.close

  const seed = `
    INSERT INTO users (id, email, display_name, settings) VALUES ('${U}', 'fred@example.test', 'Fred', '{"mealSlots":[]}');
    INSERT INTO sessions (id, user_id, expires_at) VALUES ('s', '${U}', now());
    INSERT INTO api_tokens (id, user_id, name, token_hash, hint, scopes) VALUES ('${TOKEN}', '${U}', 't', 'h', 'abcd', '[]');
    INSERT INTO pair_codes (user_id, code_hash, scopes, expires_at, token_id) VALUES ('${U}', 'h', '[]', now(), '${TOKEN}');
    INSERT INTO invites (code_hash, created_by, expires_at) VALUES ('h', '${U}', now());
    INSERT INTO user_imports (id, user_id, app, stats) VALUES ('${IMPORT}', '${U}', 'mfp', '{}');
    INSERT INTO opengym_links (user_id, base_url, token) VALUES ('${U}', 'https://example.com', 't');
    INSERT INTO ai_analyses (user_id, provider, model, status) VALUES ('${U}', 'p', 'm', 'done');
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ('${U}', 'e', 'p', 'a');
    INSERT INTO app_config (key, value) VALUES ('vapid', '{}');
    INSERT INTO body_weights (user_id, date, weight_kg, import_id) VALUES ('${U}', '2026-11-03', 80, '${IMPORT}');
    INSERT INTO diary_entries (user_id, date, meal_slot, source_kind, name, amount, unit, nutrients, snapshot, import_id, ai_analysis_id) VALUES
      ('${U}', '2026-11-03', 'lunch', 'import', 'Imported', 1, 'serving', '{"energy":300}', '{"name":"Imported"}', '${IMPORT}', NULL),
      ('${U}', '2026-11-03', 'lunch', 'ai_photo', 'Photographed', 1, 'serving', '{"energy":400}', '{"name":"Photographed"}', NULL, '${TOKEN}'),
      ('${U}', '2026-11-04', 'lunch', 'custom', 'Quick', 1, 'serving', '{"energy":500}', '{"name":"Quick"}', NULL, NULL)`
  for (const stmt of seed.split(/;\n/)) await db.execute(sql.raw(stmt))
  kept = await entries()
  tablesBefore = await tables()

  const { migrate } = URL_.startsWith('pglite:') ? await import('drizzle-orm/pglite/migrator') : await import('drizzle-orm/postgres-js/migrator')
  await migrate(db as never, { migrationsFolder: MIGRATIONS })
}, 120_000)

afterAll(async () => {
  await close()
  rmSync(before, { recursive: true, force: true })
})

it('drops the nine tables and nothing else', async () => {
  expect(tablesBefore).toEqual(expect.arrayContaining(RETIRED))
  // the pantry, what is kept about a food, what a cup of it weighs and what it is called came later, and 0035 drops the empty ones of the body data
  expect((await tables()).filter((t) => !['pantry_items', 'food_notes', 'food_pictures', 'volume_weights', 'food_names'].includes(t))).toEqual(tablesBefore.filter((t) => !RETIRED.includes(t) && !['body_measurements', 'day_notes'].includes(t)))
})

it('keeps every diary entry, without the two columns, and the weights nothing took into the records (0035)', async () => {
  expect(kept).toHaveLength(3)
  expect(await rows(sql`SELECT to_jsonb(d) AS row FROM nutrition.diary_entries d ORDER BY name`)).toEqual(kept)
  expect(await rows(sql`SELECT date::text, weight_kg FROM nutrition.body_weights`)).toEqual([{ date: '2026-11-03', weight_kg: 80 }])
})
