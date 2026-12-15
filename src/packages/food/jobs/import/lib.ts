// Shared plumbing for the import scripts: database handle, run bookkeeping, batching,
// streaming readers. Every importer upserts by (source, source_id) and can be rerun safely.

import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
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

/** Collects normalized foods and writes them in batches of `size`. */
export class FoodBatcher {
  private buf: NormalizedFood[] = []
  stats = { read: 0, written: 0, skipped: 0 }
  constructor(
    private db: Db,
    private runId: number,
    private size = 500,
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
    const r = await upsertFoods(this.db, batch, this.runId)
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
