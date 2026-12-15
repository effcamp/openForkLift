// The food data that ships with the server (catalogue/foods), shared by `pnpm db:seed` (jobs/seed.ts)
// and the one API, which loads what it doesn't have yet when it starts (build.mjs, loadCatalogue):
//  - the datasets in *.ndjson.gz (bundled.ts): USDA Foundation, SR Legacy and survey foods (CC0), and
//    the Canadian Nutrient File (Open Government Licence - Canada)
//  - a small set of NIH DSLD supplement labels (US government work), dsld/*.json
// Safe to run more than once: every row is upserted by (source, source_id).
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { and, count, eq, ne } from 'drizzle-orm'
import type { Db } from '../../db'
import { foods, importRuns } from '../../db/schema'
import { normalizeDsldLabel, type NormalizedSupplement } from '../../modules/sources/dsld'
import { upsertSupplements } from '../../modules/supplements/service'
import { openDataset } from './bundled'
import { FoodBatcher, finishRun, reason, startRun } from './lib'

/** Loads every bundled dataset; with `missingOnly`, the ones no finished import has brought in yet. True when it loaded any. */
export async function seedCatalogue(db: Db, dir: string, log: (line: string) => void = console.log, opts: { missingOnly?: boolean } = {}) {
  let loaded = false
  const wanted = async (fileName: string) => {
    if (!opts.missingOnly) return true
    const [{ n }] = await db.select({ n: count() }).from(importRuns).where(and(eq(importRuns.fileName, fileName), eq(importRuns.status, 'done')))
    return Number(n) === 0
  }

  // Foundation first (the best measured), so search has the basics within a second
  const files = (await readdir(dir)).filter((f) => f.endsWith('.ndjson.gz')).sort((a, b) => Number(b.includes('foundation')) - Number(a.includes('foundation')) || a.localeCompare(b))
  for (const file of files) {
    if (!(await wanted(file))) continue
    const { header, foods: list } = await openDataset(path.join(dir, file))
    const runId = await startRun(db, header.source, file, header.version)
    const batch = new FoodBatcher(db, runId)
    try {
      for await (const food of list) await batch.add(food)
      await batch.flush()
    } catch (e) {
      await finishRun(db, runId, batch.stats, reason(e))
      throw e
    }
    await finishRun(db, runId, batch.stats)
    log(`${header.dataset}: ${batch.stats.written} records`)
    loaded = true
  }

  const DSLD = 'seed/dsld'
  if (!(await wanted(DSLD))) return loaded
  const dsld = path.join(dir, 'dsld')
  const labels: NormalizedSupplement[] = []
  for (const f of (await readdir(dsld)).filter((f) => f.endsWith('.json'))) {
    const n = normalizeDsldLabel(JSON.parse(await readFile(path.join(dsld, f), 'utf8')))
    if (n) labels.push(n)
  }
  const runId = await startRun(db, 'dsld', DSLD, null)
  const ids = await upsertSupplements(db, labels)
  await finishRun(db, runId, { read: labels.length, written: ids.length })
  log(`NIH DSLD supplement labels: ${ids.length} records`)
  return true
}

/** What a server does at its start: all of it into an empty catalogue (a new server, or one restored
 * from a backup without it; your own foods don't count), else the datasets this version added. */
export async function loadMissing(db: Db, dir: string, log?: (line: string) => void) {
  const [{ n }] = await db.select({ n: count() }).from(foods).where(ne(foods.source, 'user'))
  return seedCatalogue(db, dir, log, { missingOnly: Number(n) > 0 })
}
