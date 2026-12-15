// Database connection.
//
// DATABASE_URL selects the driver:
//   postgres://user:pass@host:5432/db  -> PostgreSQL via postgres.js (production)
//   pglite:memory                       -> in-process Postgres (WASM), in memory (tests)
//   pglite:./data/pglite                -> in-process Postgres persisted to a directory (dev / e2e)
//
// Both expose the same Drizzle query builder. PGlite is single-process; never point two
// servers at the same pglite directory.

import path from 'node:path'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema'

export type Db = PostgresJsDatabase<typeof schema>

interface DbHandle {
  db: Db
  close: () => Promise<void>
}

// NUTRITION_MIGRATIONS: where the one API's bundle (scripts/build-api.mjs) keeps its copy.
const migrations = () => process.env.NUTRITION_MIGRATIONS || path.join(process.cwd(), 'migrations')
// The tables live in `nutrition` (migration 0024), pg_trgm in public: SQL written by hand finds
// both without a schema name.
const SEARCH_PATH = 'nutrition, public'

import { safeDatabaseUrl } from './url'

export async function createDb(url: string, opts: { migrate?: boolean } = {}): Promise<DbHandle> {
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite')
    const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
    const { drizzle } = await import('drizzle-orm/pglite')
    const target = url.slice('pglite:'.length)
    const dataDir = target === 'memory' || target === '' ? undefined : target
    const client = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { pg_trgm } })
    await client.waitReady
    await client.exec(`SET search_path TO ${SEARCH_PATH}`)
    const db = drizzle(client, { schema }) as unknown as Db
    if (opts.migrate ?? true) {
      const { migrate } = await import('drizzle-orm/pglite/migrator')
      await migrate(db as never, { migrationsFolder: migrations() })
    }
    return { db, close: () => client.close() }
  }

  const postgres = (await import('postgres')).default
  const client = postgres(safeDatabaseUrl(url), {
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    onnotice: () => {},
    connection: { search_path: SEARCH_PATH },
  })
  const db = drizzlePostgres(client, { schema })
  if (opts.migrate) {
    const { migrate } = await import('drizzle-orm/postgres-js/migrator')
    await migrate(db, { migrationsFolder: migrations() })
  }
  return { db, close: () => client.end() }
}

const g = globalThis as unknown as { __onDb?: Promise<DbHandle> }

/** Process-wide database. Migrates automatically for PGlite, or when AUTO_MIGRATE=true. */
export function getDb(): Promise<Db> {
  if (!g.__onDb) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')
    const auto = url.startsWith('pglite:') || process.env.AUTO_MIGRATE === 'true'
    g.__onDb = createDb(url, { migrate: auto }).catch((e) => {
      g.__onDb = undefined
      throw e
    })
  }
  return g.__onDb.then((h) => h.db)
}

/** Test helper: swap the process database. */
export function setDbForTests(handle: DbHandle | undefined) {
  g.__onDb = handle ? Promise.resolve(handle) : undefined
}

export { schema }
