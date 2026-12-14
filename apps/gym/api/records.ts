/* The one Postgres (root docs/WAVE3.md, packages/db), which the server needs: DATABASE_URL.
 *
 * At start the database is brought up to date (roll-forward migrations); the server keeps its own
 * state there (core: the owner, the sessions, ..., see server.js loadDb), and the gym's records.
 * While the records have no profile yet, the owner's state-<uid>.json from before records goes in
 * once (the one-time import). Devices read and write the records one at a time over /api/gym/sync,
 * and a scoped API token through /api/token/data; the server's own readers (reminders, the nudge
 * check, media) read the profile put back together from the records (cachedProfile).
 *
 * packages/db is TypeScript that Node runs as it is. Node will not strip types inside
 * node_modules, so the package is loaded from its folder: next to this one in the repo, and where
 * FORKLIFT_DB_MODULE says in the image (api/Dockerfile copies it there). */

import fs from 'node:fs'
import path from 'node:path'
// Types only: the module itself is loaded at run time from MODULE below.
import type * as DbModule from '../../../packages/db/src/index.ts'
import type { Db, ProfileRecord } from '../../../packages/db/src/index.ts'
import type { Profile } from './profile.ts'

export type { Db }
export type DbMod = typeof DbModule
export interface Records {
  db: Db
  mod: DbMod
}
/** The profile as last read, and the place in the change sequence it was read up to. */
export interface Cached {
  S: Profile
  cursor: number
}
type Log = Pick<Console, 'log' | 'error'>
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

const URL_ = process.env.DATABASE_URL || ''
const MODULE = process.env.FORKLIFT_DB_MODULE || new URL('../../../packages/db/src/index.ts', import.meta.url).href
const RETRY_MS = 5_000

let state: Records | { db: null; mod: null } = { db: null, mod: null }
// Reads of the profile, one at a time and in the order they were asked for.
let chain = Promise.resolve()

export const recordsOn = (): boolean => !!state.db

/* Opens the database and migrates it, trying again every 5 s until it answers. Exits when
 * DATABASE_URL is not a postgres:// URL: the server has nowhere to keep anything. */
export const databaseUrl = (): string => URL_

export async function openDatabase({ log = console }: { log?: Pick<Console, 'error'> } = {}): Promise<Records> {
  if (!/^postgres(ql)?:\/\//.test(URL_)) {
    log.error('gym-api: DATABASE_URL must be a postgres:// URL (the one Postgres, docs/WAVE3.md).')
    process.exit(1)
  }
  const mod = (await import(MODULE)) as DbMod
  for (;;) {
    const db = mod.openDb(URL_, { max: Math.max(1, +(process.env.DATABASE_POOL_MAX || 5) || 5) })
    try {
      await mod.migrate(db)
      const opened = { db, mod }
      state = opened
      return opened
    } catch (e) {
      await db.$client.end({ timeout: 1 }).catch(() => {})
      log.error('gym-api: database not ready, trying again in 5 s:', message(e))
      await new Promise(r => setTimeout(r, RETRY_MS))
    }
  }
}

/* The one-time import (docs/WAVE3.md): the owner's document from before records,
 * `state-<uid>.json`, goes into the records while they hold no profile, and the file is then kept
 * aside as `state-<uid>.json.imported`, like db.json. `file` is that path, or null when the server
 * has no owner yet. A file that cannot be read stays where it is and is tried again on the next
 * start; the server starts either way. Then the profile is read for the server's own readers. */
export async function startRecords({ file, log = console }: { file: string | null; log?: Log }): Promise<void> {
  const { db, mod } = state
  try {
    let raw: string | null = null
    try {
      raw = file ? fs.readFileSync(file, 'utf8') : null
    } catch (e) {
      if (!(e && typeof e === 'object' && 'code' in e && e.code === 'ENOENT')) throw e
    }
    if (raw != null && file) {
      if (!db) throw new Error('the database is not open')
      const S: unknown = JSON.parse(raw)
      if (!S || typeof S !== 'object' || Array.isArray(S)) throw new Error('not a profile document')
      if (!(await mod.hasProfile(db)) && (await mod.importProfile(db, profileOf(S as Record<string, unknown>))))
        log.log("records: imported the owner's profile")
      for (const f of [file, file + '.bak']) {
        try {
          fs.renameSync(f, f + '.imported')
        } catch {
          /* not there */
        }
      }
      log.log(`records: kept ${path.basename(file)} aside as ${path.basename(file)}.imported`)
    }
  } catch (e) {
    log.error("records: the owner's document was not imported (the next start tries again):", message(e))
  }
  await refreshProfile()
  started = true
  setInterval(() => {
    void refreshProfile()
  }, FULL_EVERY_MS).unref()
}

/** The database and the sync functions, or null before openDatabase. */
export const records = (): Records | null => (state.db ? state : null)
/** Whether devices and tokens may use the records: once the import ran and the profile was read,
    so that nothing a device writes lands before the import, which needs an empty profile. */
let started = false
export const recordsStarted = (): boolean => started && !!state.db

/* The owner's profile as the records hold it (packages/db joinProfile), for the server's own
 * readers that cannot wait on the database: the reminder tick, the nudge check, the language of a
 * push, the media store. `cursor` is the place in the change sequence it was read up to. Null until
 * the first read. Brought up to date after every write of records (refreshProfile), and only this
 * server writes them: with the records written since the cursor, so a set logged does not read the
 * whole history again, and read whole every ten minutes all the same, in case a write took its
 * place in the sequence before one already read and committed after it. */
const FULL_EVERY_MS = 10 * 60_000
let cached: Cached | null = null
let places: Map<string, number | null> | null = null // kind + '\u0000' + id -> ord, of every live record: the order of the lists
let fullAt = 0
const listeners: ((c: Cached) => void)[] = []
export const cachedProfile = (): Cached | null => cached
/** `fn(cached)` after every read of the profile (the media store's bookkeeping). */
export const onProfile = (fn: (c: Cached) => void): void => {
  listeners.push(fn)
}

async function readWhole({ db, mod }: Records): Promise<Cached> {
  // The cursor first: a write landing in between is read again next time.
  const cursor = await mod.currentCursor(db)
  const recs = await mod.loadRecords(db)
  places = new Map(recs.map((r: ProfileRecord) => [r.kind + '\u0000' + r.id, r.ord]))
  fullAt = Date.now()
  return { S: mod.joinProfile(recs), cursor }
}
async function readSince({ db, mod }: Records, from: Cached): Promise<Cached> {
  let { S, cursor } = from
  const known = places ?? (places = new Map<string, number | null>())
  for (;;) {
    const page = await mod.changesSince(db, cursor, 1000)
    if (page.records.length) {
      S = mod.patchProfile(S, page.records, (kind, id) => known.get(kind + '\u0000' + id))
      for (const r of page.records) {
        const k = r.kind + '\u0000' + r.id
        if (r.deleted) known.delete(k)
        else known.set(k, r.ord)
      }
    }
    cursor = page.cursor
    if (!page.more) return S === from.S ? from : { S, cursor }
  }
}

async function readNext(r: Records): Promise<void> {
  const next = !cached || Date.now() - fullAt > FULL_EVERY_MS ? await readWhole(r) : await readSince(r, cached)
  if (next === cached) return
  cached = next
  for (const fn of listeners) {
    try {
      fn(next)
    } catch (e) {
      console.error('records: profile listener', message(e))
    }
  }
}

/** Brings the profile up to date, in line behind any read already asked for. Never rejects. */
export function refreshProfile(): Promise<void> {
  const r = records()
  if (!r) return chain
  chain = chain
    .then(() => readNext(r))
    .catch((e: unknown) => {
      fullAt = 0
      console.error('records: reading the profile', message(e))
    })
  return chain
}

/** Waits for the reads in line (tests, shutdown). */
export const settled = async (): Promise<void> => {
  let c
  do {
    c = chain
    await c
  } while (c !== chain)
}

/** Waits for what is in line, then closes the database (shutdown). */
export async function stopRecords(): Promise<void> {
  await settled()
  if (state.db) await state.db.$client.end({ timeout: 5 })
  state = { db: null, mod: null }
  cached = null
  places = null
  started = false
}

// What the old document sync kept beside the profile: its log of deletions and edits and the
// reset stamp. Records keep their own deletions, so none of it is anyone's data.
const DOC_SYNC = new Set(['deleted', 'edited', 'undone', 'resetAt', 'resetIds'])

/** The profile in a stored document: without the server's own bookkeeping (`_rev`, `_wid`,
    `_unstamped`, ...) and document sync's (packages/db's splitProfile leaves them out too). */
export function profileOf(S: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(S ?? {}).filter(([k]) => !k.startsWith('_') && !DOC_SYNC.has(k)))
}
