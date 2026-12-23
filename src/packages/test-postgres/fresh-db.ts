// Loaded first in every process of a test run (shared.ts). A gym API server (server.ts) started
// without a DATABASE_URL gets a database of its own on the run's Postgres, named after its DATA_DIR.
import crypto from 'node:crypto'
import path from 'node:path'

function shared(base: string | undefined): string {
  if (!base) throw new Error('FORKLIFT_TEST_PG is not set: run the tests with the shared setup (shared.ts)')
  return base
}

/** The database of the server whose data folder is `dataDir`, on the run's Postgres. */
export function databaseFor(dataDir: string, base: string | undefined = process.env.FORKLIFT_TEST_PG): string {
  const url = new URL(shared(base))
  url.pathname = '/t_' + crypto.createHash('sha1').update(path.resolve(dataDir)).digest('hex').slice(0, 20)
  return url.href
}

/** The same, made when it is not there yet: for a test that puts something in before its server starts. */
export async function createDatabaseFor(
  dataDir: string,
  base: string | undefined = process.env.FORKLIFT_TEST_PG
): Promise<string> {
  const url = databaseFor(dataDir, base)
  const { default: pg } = await import('pg')
  const admin = new pg.Client({ connectionString: shared(base) })
  await admin.connect()
  try {
    await admin.query(`create database "${new URL(url).pathname.slice(1)}"`)
  } catch (e) {
    // 42P04, already there: the same server, started again
    if (!(e instanceof Error && 'code' in e && e.code === '42P04')) throw e
  } finally {
    await admin.end()
  }
  return url
}

if (process.env.FORKLIFT_TEST_PG && !process.env.DATABASE_URL && /(^|[/\\])server\.[jt]s$/.test(process.argv[1] || ''))
  process.env.DATABASE_URL = await createDatabaseFor(process.env.DATA_DIR || process.cwd())
