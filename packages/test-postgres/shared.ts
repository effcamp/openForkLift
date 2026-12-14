// One Postgres for a whole test run, and a database of its own for every server a test starts.
//
// node:test:  node --test --test-global-setup=<this package>/shared.ts test/*.test.js
// vitest:     globalSetup: ['@forklift/test-postgres/shared']
//
// The setup starts the container once and puts its address in FORKLIFT_TEST_PG, and has every
// process of the run load fresh-db.ts first (NODE_OPTIONS). That one gives a server it finds
// started without a DATABASE_URL a database of its own, named after its DATA_DIR, so a restarted
// server finds its data again and two servers never share any. Tests read that database with
// databaseFor(dataDir).
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { startPostgres, type TestPostgres } from './index.ts'

let pg: TestPostgres | null = null

export async function globalSetup() {
  pg = await startPostgres()
  process.env.FORKLIFT_TEST_PG = pg.url
  const preload = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fresh-db.ts')).href
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import=${preload}`.trim()
}

export async function globalTeardown() {
  await pg?.stop()
  pg = null
}

// vitest's form: setup returns its teardown.
export default async function setup() {
  await globalSetup()
  return globalTeardown
}
