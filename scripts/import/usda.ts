// Import a USDA FoodData Central JSON download.
//
//   npm run import:usda -- ./imports/FoodData_Central_foundation_food_json_2026-04-30.json
//   npm run import:usda -- ./imports/FoodData_Central_sr_legacy_food_json_2018-04.json --limit=1000
//
// Download from https://fdc.nal.usda.gov/download-datasets (JSON format, unzip first; .json.gz
// works too). Foundation, SR Legacy, Survey (FNDDS) and Branded files are all supported.
import path from 'node:path'
import { normalizeFdcFood } from '../../src/modules/sources/usda'
import { args, FoodBatcher, finishRun, openDb, startRun, streamJsonArray } from './lib'

const { positional, flags } = args()
const file = positional[0]
if (!file) {
  console.error('usage: npm run import:usda -- <FoodData_Central_*.json[.gz]> [--limit=N]')
  process.exit(1)
}
const limit = flags.limit ? Number(flags.limit) : Infinity
const { db, close } = await openDb()
const version = /(\d{4}-\d{2}(-\d{2})?)/.exec(path.basename(file))?.[1] ?? null
const runId = await startRun(db, 'usda', path.basename(file), version)
const batch = new FoodBatcher(db, runId)
try {
  for await (const food of streamJsonArray(file)) {
    if (batch.stats.read >= limit) break
    await batch.add(normalizeFdcFood(food))
  }
  await batch.flush()
  await finishRun(db, runId, batch.stats)
  console.log(`\nUSDA import done: ${JSON.stringify(batch.stats)}`)
} catch (e) {
  await finishRun(db, runId, batch.stats, (e as Error).message)
  throw e
} finally {
  await close()
}
