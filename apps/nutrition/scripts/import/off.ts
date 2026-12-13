// Import an Open Food Facts JSONL export (https://world.openfoodfacts.org/data, the
// "openfoodfacts-products.jsonl.gz" file). The full file is very large; filter it:
//
//   npm run import:off -- ./imports/openfoodfacts-products.jsonl.gz --country=switzerland --limit=50000
//
// --country matches countries_tags (en:switzerland). Products without a name or code are skipped.
// Licence: ODbL 1.0. Keep the attribution; if you redistribute the database, share it alike.
import path from 'node:path'
import { normalizeOffProduct } from '../../src/modules/sources/off'
import { args, FoodBatcher, finishRun, openDb, readLines, startRun } from './lib'

const { positional, flags } = args()
const file = positional[0]
if (!file) {
  console.error('usage: npm run import:off -- <openfoodfacts-products.jsonl[.gz]> [--country=switzerland] [--limit=N]')
  process.exit(1)
}
const limit = flags.limit ? Number(flags.limit) : Infinity
const country = flags.country ? `en:${flags.country.toLowerCase()}` : null
const { db, close } = await openDb()
const runId = await startRun(db, 'off', path.basename(file), null)
const batch = new FoodBatcher(db, runId)
let filtered = 0
try {
  for await (const line of readLines(file)) {
    if (batch.stats.written + batch.stats.read - batch.stats.skipped >= limit) break
    let p: Record<string, unknown>
    try {
      p = JSON.parse(line)
    } catch {
      continue
    }
    if (country && !(Array.isArray(p.countries_tags) && p.countries_tags.includes(country))) {
      filtered++
      continue
    }
    await batch.add(normalizeOffProduct(p))
  }
  await batch.flush()
  await finishRun(db, runId, { ...batch.stats, filtered })
  console.log(`\nOpen Food Facts import done: ${JSON.stringify({ ...batch.stats, filtered })}`)
} catch (e) {
  await finishRun(db, runId, batch.stats, (e as Error).message)
  throw e
} finally {
  await close()
}
