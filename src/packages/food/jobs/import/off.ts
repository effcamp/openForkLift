// Import the products of one country from Open Food Facts' daily export.
//
//   pnpm import:off --country=canada                       # streams the CSV export (about 1.6 GB) from OFF
//   pnpm import:off ./imports/openfoodfacts-products.jsonl.gz --country=switzerland --limit=50000
//   pnpm import:off --country=canada --if-older=30         # nothing to do when the last one is newer (days)
//
// Takes the CSV export (*.csv, *.csv.gz) and the JSONL one, from a file or an https address, and
// keeps nothing of it on disk. --country matches countries_tags (en:canada). Only products with a
// barcode, a name, energy, protein, fat and carbs are stored; the rest still come from a live lookup
// when scanned. Licence: ODbL 1.0. Keep the attribution; if you redistribute the database, share it alike.
import { and, desc, eq } from 'drizzle-orm'
import { importRuns } from '../../db/schema'
import { hasUsableLabel, normalizeOffProduct, offCsvProduct } from '../../modules/sources/off'
import { config } from '../../server/config'
import { args, FoodBatcher, finishRun, openDb, readMatchingLines, reason, startRun } from './lib'
import { DAY_MS, today } from '@forklift/core/time'

const EXPORT = 'https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz'

const { positional, flags } = args()
const country = flags.country?.toLowerCase().replace(/\s+/g, '-') ?? null
const file = positional[0] ?? (country ? EXPORT : null)
if (!file || flags.country === 'true') {
  console.error('usage: pnpm import:off [<products.csv[.gz] or .jsonl[.gz], a file or an https address>] --country=canada [--limit=N] [--if-older=DAYS]')
  process.exit(1)
}
const limit = flags.limit ? Number(flags.limit) : Infinity
const { db, close } = await openDb()
const name = `${file.split('/').at(-1)}${country ? ` (${country})` : ''}`

async function run(from: string) {
  if (flags['if-older']) {
    const [last] = await db
      .select({ at: importRuns.startedAt })
      .from(importRuns)
      .where(and(eq(importRuns.source, 'off'), eq(importRuns.fileName, name), eq(importRuns.status, 'done')))
      .orderBy(desc(importRuns.startedAt))
      .limit(1)
    if (last && Date.now() - last.at.getTime() < Number(flags['if-older']) * DAY_MS) return
  }
  const isCsv = /\.(csv|tsv)(\.gz)?$/.test(from)
  const tag = country && `en:${country}`
  const runId = await startRun(db, 'off', name, today('UTC'))
  const batch = new FoodBatcher(db, runId, 500, { changedOnly: true })
  let filtered = 0
  let header: string[] | null = null
  try {
    // most lines are other countries' products: they are dropped before they are even decoded
    for await (const line of readMatchingLines(from, tag, { userAgent: config().OFF_USER_AGENT, keepFirst: isCsv })) {
      if (batch.stats.read - batch.stats.skipped >= limit) break
      let p: Record<string, unknown>
      if (isCsv) {
        const cells = line.split('\t')
        if (!header) {
          header = cells
          continue
        }
        p = offCsvProduct(Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])))
      } else {
        try {
          p = JSON.parse(line) as Record<string, unknown>
        } catch {
          continue
        }
      }
      if (tag && !(Array.isArray(p.countries_tags) && p.countries_tags.includes(tag))) {
        filtered++
        continue
      }
      const food = normalizeOffProduct(p)
      await batch.add(food && hasUsableLabel(food) ? food : null)
    }
    await batch.flush()
    if (isCsv && !header?.includes('countries_tags')) throw new Error('The export has no countries_tags column')
    await finishRun(db, runId, { ...batch.stats, filtered })
    console.log(`Open Food Facts${country ? ` (${country})` : ''}: ${batch.stats.read - batch.stats.skipped} products, ${batch.stats.written} new or changed`)
  } catch (e) {
    await finishRun(db, runId, batch.stats, reason(e))
    throw new Error(`Open Food Facts import stopped: ${reason(e)}`, { cause: e })
  }
}
try {
  await run(file)
} catch (e) {
  // one line: the API logs it (build.mjs, refreshProducts)
  console.error((e as Error).message)
  process.exitCode = 1
} finally {
  await close()
}
