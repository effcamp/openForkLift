// The bundled public-domain catalogue, shared by `pnpm db:seed` (scripts/seed.ts) and the one API,
// which seeds an empty catalogue on its first start (scripts/build-api.mjs, seedIfEmpty):
//  - USDA FoodData Central Foundation Foods (CC0), catalogue/foods/usda-foundation-*.json.gz
//  - a small set of NIH DSLD supplement labels (US government work), catalogue/foods/dsld/*.json
// Safe to run more than once: every row is upserted by (source, source_id).
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Db } from '../../db'
import { normalizeFdcFood } from '../../modules/sources/usda'
import { normalizeDsldLabel, type NormalizedSupplement } from '../../modules/sources/dsld'
import { upsertSupplements } from '../../modules/supplements/service'
import { FoodBatcher, finishRun, startRun, streamJsonArray } from './lib'

export async function seedCatalogue(db: Db, dir: string, log: (line: string) => void = console.log) {
  const usdaFile = (await readdir(dir)).find((f) => f.startsWith('usda-foundation-'))
  if (usdaFile) {
    const runId = await startRun(db, 'usda', usdaFile, /(\d{4}-\d{2}-\d{2})/.exec(usdaFile)?.[1] ?? null)
    const batch = new FoodBatcher(db, runId)
    for await (const food of streamJsonArray(path.join(dir, usdaFile))) await batch.add(normalizeFdcFood(food))
    await batch.flush()
    await finishRun(db, runId, batch.stats)
    log(`USDA Foundation Foods: ${batch.stats.written} records`)
  }
  const dsld = path.join(dir, 'dsld')
  const labels: NormalizedSupplement[] = []
  for (const f of (await readdir(dsld)).filter((f) => f.endsWith('.json'))) {
    const n = normalizeDsldLabel(JSON.parse(await readFile(path.join(dsld, f), 'utf8')))
    if (n) labels.push(n)
  }
  const runId = await startRun(db, 'dsld', 'seed/dsld', null)
  const ids = await upsertSupplements(db, labels)
  await finishRun(db, runId, { read: labels.length, written: ids.length })
  log(`NIH DSLD supplement labels: ${ids.length} records`)
}
