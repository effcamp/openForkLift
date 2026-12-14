// src/db/index.ts for the on-phone build: PGlite (Postgres as WebAssembly) kept in IndexedDB.
//
// First start: the catalogue arrives as a ready-made database (seed.tar.gz, built by
// scripts/local/build.mjs), so nothing has to be imported on the phone. Every start after that
// runs the migrations a newer app brought along; the person's data stays where it is.
import { PGlite } from '@electric-sql/pglite'
import { OpfsAhpFS } from '@electric-sql/pglite/opfs-ahp'
import { drizzle } from 'drizzle-orm/pglite'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from '../../src/db/schema'
import { MIGRATIONS } from '../migrations.gen'
import { sha256 } from './crypto'
import { LocalBuffer } from './buffer'
import { readFile, writeFile } from './fs'

export type Db = PostgresJsDatabase<typeof schema>

interface DbHandle {
  db: Db
  close: () => Promise<void>
}

// The same extension as '@electric-sql/pglite/contrib/pg_trgm', under another file name: Android's
// packaging unpacks every *.gz it finds in an app and drops the ending, so a file called
// pg_trgm.tar.gz is not there any more once the APK is built. The same goes for the catalogue.
const pg_trgm = {
  name: 'pg_trgm',
  setup: async () => ({ bundlePath: new URL('../pg_trgm.bundle', import.meta.url) }),
}

const NAME = 'opennutrition'

/** How far the start has come, for the page's first screen. */
export type BootStep = 'opening' | 'catalogue' | 'migrating' | 'ready'

/** What the start spent its time on, in ms since the worker began (read by the tests). */
export const bootTimes: [string, number][] = []
const mark = (what: string) => bootTimes.push([what, Math.round(performance.now())])
let onStep: (s: BootStep) => void = () => {}
export function onBootStep(fn: (s: BootStep) => void) {
  onStep = fn
}

// Where the database lives. The web view's private file system (OPFS) is read as needed, so the
// app opens in about a second; IndexedDB has to be loaded into memory as a whole on every start
// (many seconds for a catalogue of this size) and is only the fallback for an old web view.
// A database that already exists stays where it is.
type Store = 'opfs' | 'idb'
let store: Store | null = null

async function idbExists(): Promise<boolean> {
  try {
    const all = await indexedDB.databases()
    return all.some((d) => d.name?.includes(NAME) && !d.name.includes('files'))
  } catch {
    // a web view without indexedDB.databases(): assume it exists, so nothing is ever overwritten
    return true
  }
}

// Safari's web view (the iPhone app) allows only a couple of hundred open sync access handles, far
// fewer than PGlite's OPFS pool needs for this database, so there it is always IndexedDB.
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent)

async function opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (webkit) return null
  try {
    const root = await navigator.storage.getDirectory()
    // the synchronous file access PGlite needs only exists in workers of newer web views
    const ok = typeof (globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle?.prototype === 'object' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype
    return ok ? root : null
  } catch {
    return null
  }
}

async function opfsExists(): Promise<boolean> {
  const root = await opfsRoot()
  if (!root) return false
  try {
    await root.getDirectoryHandle(NAME)
    return true
  } catch {
    return false
  }
}

async function pickStore(): Promise<Store> {
  if (store) return store
  if (await opfsExists()) store = 'opfs'
  else if (await idbExists()) store = 'idb'
  else store = (await opfsRoot()) ? 'opfs' : 'idb'
  return store
}

async function exists(): Promise<boolean> {
  return (await pickStore()) === 'opfs' ? opfsExists() : idbExists()
}

async function seed(): Promise<Blob | null> {
  try {
    const res = await fetch(new URL('../seed.bundle', import.meta.url))
    return res.ok ? await res.blob() : null
  } catch {
    return null
  }
}

/** The same bookkeeping as drizzle's migrator, with the SQL from the bundle instead of a folder. */
async function migrate(db: Db) {
  const migrations = MIGRATIONS.map((m) => ({
    sql: m.sql.split('--> statement-breakpoint'),
    bps: true,
    folderMillis: m.when,
    hash: LocalBuffer.from(sha256(new TextEncoder().encode(m.sql))).toString('hex'),
  }))
  const d = db as unknown as { dialect: { migrate: (m: unknown, session: unknown, config: object) => Promise<void> }; session: unknown }
  await d.dialect.migrate(migrations, d.session, {})
}

let current: PGlite | null = null

async function open(loadDataDir?: Blob): Promise<DbHandle> {
  const where = await pickStore()
  mark('store ' + where)
  // a Postgres data directory with the catalogue is about 1,100 files; the pool of open file
  // handles must hold all of them and what comes on top (the default of 1,000 is too small)
  const place = where === 'opfs' ? { fs: new OpfsAhpFS(NAME, { initialPoolSize: 1250, maintainedPoolSize: 150 }) } : { dataDir: `idb://${NAME}` }
  const client = new PGlite({ ...place, extensions: { pg_trgm }, ...(loadDataDir ? { loadDataDir } : {}) })
  await client.waitReady
  // The tables live in `nutrition` since migration 0024 (src/db/index.ts), pg_trgm in public.
  await client.exec('SET search_path TO nutrition, public')
  mark('postgres up')
  current = client
  const db = drizzle(client, { schema }) as unknown as Db
  onStep('migrating')
  await migrate(db)
  mark('migrated')
  onStep('ready')
  return {
    db,
    close: async () => {
      if (current === client) current = null
      await client.close()
    },
  }
}

const SEEDED = '/.catalogue-loaded'

/** Nothing of the person's own in it yet: a database a first start left behind half-made. */
async function untouched(db: Db): Promise<boolean> {
  const d = db as unknown as { session: { all: (q: unknown) => Promise<{ n: number }[]> } }
  const { sql } = await import('drizzle-orm')
  const [row] = await d.session.all(sql`select (select count(*) from foods)::int + (select count(*) from diary_entries)::int + (select count(*) from body_weights)::int as n`)
  return row.n === 0
}

export async function createDb(): Promise<DbHandle> {
  onStep('opening')
  const fresh = !(await exists())
  if (fresh) {
    onStep('catalogue')
    const packed = await seed()
    mark('catalogue fetched')
    const h = await open(packed ?? undefined)
    if (packed) await writeFile(SEEDED, '1')
    return h
  }
  const h = await open()
  // A first start that broke off (the app was closed, the catalogue did not load) leaves an empty
  // database behind. As long as nothing was logged, start over with the catalogue.
  const marked = await readFile(SEEDED).then(() => true, () => false)
  if (!marked && (await untouched(h.db))) {
    const packed = await seed()
    if (packed) {
      onStep('catalogue')
      await h.close()
      await deleteDatabases()
      const again = await open(packed)
      await writeFile(SEEDED, '1')
      return again
    }
  }
  return h
}

const g = globalThis as unknown as { __onDb?: Promise<DbHandle> }

/** Everything on this phone as one file: the database's data directory, packed. */
export async function backup(): Promise<Blob> {
  await getDb()
  if (!current) throw new Error('the database is not open')
  await current.exec('CHECKPOINT')
  return current.dumpDataDir('gzip')
}

async function deleteDatabases(): Promise<void> {
  if ((await pickStore()) === 'opfs') {
    const root = await opfsRoot()
    await root?.removeEntry(NAME, { recursive: true }).catch(() => {})
    return
  }
  const all = await indexedDB.databases()
  await Promise.all(
    all
      .filter((d) => d.name?.includes(NAME) && !d.name.includes('files'))
      .map(
        (d) =>
          new Promise<void>((resolve, reject) => {
            const req = indexedDB.deleteDatabase(d.name!)
            req.onsuccess = () => resolve()
            req.onerror = () => reject(req.error)
            req.onblocked = () => reject(new Error('the database is still in use'))
          }),
      ),
  )
}

/** A gzip that unpacks without error and holds a Postgres data directory (its PG_VERSION file). */
async function looksLikeBackup(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  if (head[0] !== 0x1f || head[1] !== 0x8b) return false
  const mark = new TextEncoder().encode('PG_VERSION')
  let found = false
  let carry = new Uint8Array(0)
  try {
    const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (found) continue
      // a name may sit across two chunks: keep the last few bytes of the one before
      const buf = new Uint8Array(carry.length + value.length)
      buf.set(carry)
      buf.set(value, carry.length)
      outer: for (let i = 0; i + mark.length <= buf.length; i++) {
        for (let j = 0; j < mark.length; j++) if (buf[i + j] !== mark[j]) continue outer
        found = true
        break
      }
      carry = buf.slice(Math.max(0, buf.length - mark.length))
    }
  } catch {
    return false
  }
  return found
}

export async function restore(file: Blob): Promise<void> {
  // PGlite is only handed something that is at least a packed data directory
  if (!(await looksLikeBackup(file))) throw new Error('not_a_backup')
  let probe: PGlite | null = null
  try {
    probe = new PGlite({ extensions: { pg_trgm }, loadDataDir: file })
    await probe.waitReady
    await probe.exec('SET search_path TO nutrition, public')
    await probe.query('select 1 from users limit 1')
    await probe.query('select 1 from diary_entries limit 1')
  } catch {
    throw new Error('not_a_backup')
  } finally {
    await probe?.close().catch(() => {})
  }
  const old = g.__onDb
  g.__onDb = undefined
  if (old) await (await old).close().catch(() => {})
  await deleteDatabases()
  g.__onDb = open(file).catch((e) => {
    g.__onDb = undefined
    throw e
  })
  await g.__onDb
}

export function getDb(): Promise<Db> {
  g.__onDb ??= createDb().catch((e) => {
    g.__onDb = undefined
    throw e
  })
  return g.__onDb.then((h) => h.db)
}

export function setDbForTests(handle: DbHandle | undefined) {
  g.__onDb = handle ? Promise.resolve(handle) : undefined
}

export { schema }
