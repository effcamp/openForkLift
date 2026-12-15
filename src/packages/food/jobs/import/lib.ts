// Shared plumbing for the import scripts: database handle, run bookkeeping, batching,
// streaming readers. Every importer upserts by (source, source_id) and can be rerun safely.

import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createGunzip } from 'node:zlib'
import { eq } from 'drizzle-orm'
import { orExit } from '@forklift/env'
import { createDb, type Db } from '../../db'
import { importRuns } from '../../db/schema'
import { upsertFoods } from '../../modules/foods/service'
import type { NormalizedFood } from '../../modules/sources/types'
import { config, jobConfig } from '../../server/config'

export function args(): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = []
  const flags: Record<string, string> = {}
  for (const a of process.argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a)
    if (m) flags[m[1]] = m[2] ?? 'true'
    else positional.push(a)
  }
  return { positional, flags }
}

export async function openDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const { DATABASE_URL, NUTRITION_MIGRATIONS } = orExit(jobConfig)
  return createDb(DATABASE_URL, { migrate: true, migrations: NUTRITION_MIGRATIONS, max: config().DATABASE_POOL_MAX })
}

export async function startRun(db: Db, source: string, fileName: string | null, sourceVersion: string | null) {
  const [r] = await db.insert(importRuns).values({ source, fileName, sourceVersion }).returning()
  return r.id
}

export async function finishRun(db: Db, id: number, stats: Record<string, number>, error?: string) {
  await db
    .update(importRuns)
    .set({ status: error ? 'failed' : 'done', stats, error: error ?? null, finishedAt: new Date() })
    .where(eq(importRuns.id, id))
}

/** What went wrong, short: a failed query's own message is the whole query with its values. */
export const reason = (e: unknown): string => {
  const { cause, message } = e as Error
  return (cause instanceof Error ? cause.message : message).slice(0, 500)
}

/** Collects normalized foods and writes them in batches of `size`. */
export class FoodBatcher {
  private buf: NormalizedFood[] = []
  stats = { read: 0, written: 0, skipped: 0 }
  constructor(
    private db: Db,
    private runId: number,
    private size = 500,
    private opts: { changedOnly?: boolean } = {},
  ) {}
  async add(f: NormalizedFood | null) {
    this.stats.read++
    if (!f) {
      this.stats.skipped++
      return
    }
    this.buf.push(f)
    if (this.buf.length >= this.size) await this.flush()
  }
  async flush() {
    if (!this.buf.length) return
    const batch = this.buf
    this.buf = []
    const r = await upsertFoods(this.db, batch, this.runId, this.opts)
    this.stats.written += r.length
    if (process.stdout.isTTY) process.stdout.write(`\r  ${this.stats.written} records written`)
  }
}

function openText(file: string) {
  const s = createReadStream(file)
  return file.endsWith('.gz') ? s.pipe(createGunzip()) : s
}

export async function* readLines(file: string): AsyncGenerator<string> {
  const rl = createInterface({ input: openText(file), crlfDelay: Infinity })
  for await (const line of rl) if (line.trim()) yield line
}

async function openBytes(from: string, userAgent: string): Promise<AsyncIterable<Buffer>> {
  let bytes: Readable
  if (from.startsWith('https://')) {
    const r = await fetch(from, { headers: { 'User-Agent': userAgent } })
    if (!r.ok || !r.body) throw new Error(`${from} answered ${r.status}`)
    bytes = Readable.fromWeb(r.body as ReadableStream)
  } else bytes = createReadStream(from)
  if (!from.endsWith('.gz')) return bytes
  // pipe() doesn't pass an error on: a download that breaks off must fail the import
  const unzipped = createGunzip({ chunkSize: 256 * 1024 })
  bytes.on('error', (e) => unzipped.destroy(e))
  return bytes.pipe(unzipped)
}

/**
 * The lines of a (very large) file or https download that contain `needle`, found in the bytes, so
 * the others cost next to nothing. `keepFirst` passes the first line whatever it holds (a CSV header).
 */
export async function* readMatchingLines(from: string, needle: string | null, opts: { userAgent: string; keepFirst?: boolean }): AsyncGenerator<string> {
  let rest: Buffer[] = []
  let first = opts.keepFirst ?? false
  const take = (line: Buffer) => {
    const wanted = line.length > 0 && (first || !needle || line.includes(needle))
    first = false
    // Postgres takes no NUL in text, and the odd product has one
    return wanted ? line.toString('utf8').replaceAll('\0', '').replaceAll('\\u0000', '').replace(/\r$/, '') : null
  }
  for await (const chunk of await openBytes(from, opts.userAgent)) {
    let start = 0
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      const part = chunk.subarray(start, end)
      const line = take(rest.length ? Buffer.concat([...rest, part]) : part)
      rest = []
      start = end + 1
      if (line !== null) yield line
    }
    if (start < chunk.length) rest.push(chunk.subarray(start))
  }
  const last = rest.length ? take(Buffer.concat(rest)) : null
  if (last !== null) yield last
}

/**
 * Stream the objects of the first JSON array in a file without loading it whole, so the
 * multi-gigabyte FoodData Central "Branded" download imports in constant memory.
 */
export async function* streamJsonArray(file: string): AsyncGenerator<unknown> {
  let depth = 0
  let inString = false
  let escape = false
  let started = false
  let buf = ''
  for await (const chunk of openText(file)) {
    const s = chunk.toString('utf8')
    for (let i = 0; i < s.length; i++) {
      const c = s[i]
      if (!started) {
        if (c === '[') started = true
        continue
      }
      if (depth === 0) {
        if (c === '{') {
          depth = 1
          buf = '{'
        } else if (c === ']') return
        continue
      }
      buf += c
      if (inString) {
        if (escape) escape = false
        else if (c === '\\') escape = true
        else if (c === '"') inString = false
        continue
      }
      if (c === '"') inString = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') {
        depth--
        if (depth === 0) {
          yield JSON.parse(buf)
          buf = ''
        }
      }
    }
  }
}
