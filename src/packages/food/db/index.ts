// Database connection.
//
// The URL selects the driver:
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

interface DbOptions {
  migrate?: boolean
  /** Where the migrations are: the bundle and the image keep a copy (build.mjs). Default: ./migrations. */
  migrations?: string
  /** Connections it may open. */
  max?: number
}
// The tables live in `nutrition` (migration 0024) and `food_catalogue` (0026), pg_trgm in public: SQL
// written by hand finds them without a schema name.
const SEARCH_PATH = 'nutrition, food_catalogue, public'

import { safeDatabaseUrl } from './url'

export async function createDb(url: string, opts: DbOptions = {}): Promise<DbHandle> {
  const migrationsFolder = opts.migrations ?? path.join(process.cwd(), 'migrations')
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
      await migrate(db as never, { migrationsFolder })
    }
    return { db, close: () => client.close() }
  }

  const postgres = (await import('postgres')).default
  const client = postgres(safeDatabaseUrl(url), {
    max: opts.max ?? 10,
    onnotice: () => {},
    connection: { search_path: SEARCH_PATH },
  })
  const db = drizzlePostgres(client, { schema })
  if (opts.migrate) {
    const { migrate } = await import('drizzle-orm/postgres-js/migrator')
    await migrate(db, { migrationsFolder })
  }
  return { db, close: () => client.end() }
}

let open: DbHandle | undefined

/** The process's database: the one `useDb` was given. */
export async function getDb(): Promise<Db> {
  if (!open) throw new Error('the food database is not open')
  return open.db
}

export function useDb(handle: DbHandle | undefined) {
  open = handle
}

export { schema }
