// Import supplement labels from the NIH Dietary Supplement Label Database API.
//
//   pnpm import:dsld -- --query="creatine monohydrate" --limit=25
//   pnpm import:dsld -- --ids=245197,204235
//   pnpm import:dsld -- --dir=../../../catalogue/foods/dsld          (label JSON files already downloaded)
//
// The script waits between API calls to stay well inside the public API's limits.
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { dsldLabel, dsldSearch, normalizeDsldLabel, type NormalizedSupplement } from '../../modules/sources/dsld'
import { upsertSupplements } from '../../modules/supplements/service'
import { args, finishRun, openDb, startRun } from './lib'

const { flags } = args()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const { db, close } = await openDb()
const runId = await startRun(db, 'dsld', flags.dir ?? flags.query ?? flags.ids ?? null, null)
const stats = { read: 0, written: 0, skipped: 0 }
try {
  const labels: NormalizedSupplement[] = []
  if (flags.dir) {
    for (const f of (await readdir(flags.dir)).filter((f) => f.endsWith('.json')).sort()) {
      stats.read++
      const n = normalizeDsldLabel(JSON.parse(await readFile(path.join(flags.dir, f), 'utf8')))
      if (n) labels.push(n)
      else stats.skipped++
    }
  } else {
    let ids: string[] = flags.ids ? flags.ids.split(',').map((s) => s.trim()) : []
    if (flags.query) {
      const hits = await dsldSearch(flags.query, Number(flags.limit ?? 25))
      ids = hits.filter((h) => flags['include-off-market'] || !h.offMarket).map((h) => h.id)
    }
    for (const id of ids) {
      stats.read++
      const n = await dsldLabel(id)
      if (n) labels.push(n)
      else stats.skipped++
      await sleep(400)
    }
  }
  stats.written = (await upsertSupplements(db, labels)).length
  await finishRun(db, runId, stats)
  console.log(`DSLD import done: ${JSON.stringify(stats)}`)
} catch (e) {
  await finishRun(db, runId, stats, (e as Error).message)
  throw e
} finally {
  await close()
}
