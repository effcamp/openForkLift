// Loaded first in every process of a test run (shared.js). A gym API server (server.ts) started
// without a DATABASE_URL gets a database of its own on the run's Postgres, named after its DATA_DIR.
import crypto from 'node:crypto'
import path from 'node:path'

/** The database of the server whose data folder is `dataDir`, on the run's Postgres. */
export function databaseFor(dataDir, base = process.env.FORKLIFT_TEST_PG) {
  if (!base) throw new Error('FORKLIFT_TEST_PG is not set: run the tests with the shared setup (shared.js)')
  const url = new URL(base)
  url.pathname = '/t_' + crypto.createHash('sha1').update(path.resolve(dataDir)).digest('hex').slice(0, 20)
  return url.href
}

const base = process.env.FORKLIFT_TEST_PG
if (base && !process.env.DATABASE_URL && /(^|[/\\])server\.[jt]s$/.test(process.argv[1] || '')) {
  const url = databaseFor(process.env.DATA_DIR || process.cwd(), base)
  const { default: pg } = await import('pg')
  const admin = new pg.Client({ connectionString: base })
  await admin.connect()
  try { await admin.query(`create database "${new URL(url).pathname.slice(1)}"`) }
  catch (e) { if (e.code !== '42P04') throw e }   // already there: the same server, started again
  finally { await admin.end() }
  process.env.DATABASE_URL = url
}
