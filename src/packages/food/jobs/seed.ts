// Seed a fresh server with the bundled public-domain data (scripts/import/seed-catalogue.ts).
// The one API does this by itself when the catalogue is empty; run it again to refresh.
// Safe to run more than once. Larger datasets: see docs/FOOD_DATA.md.
import path from 'node:path'
import { openDb } from './import/lib'
import { seedCatalogue } from './import/seed-catalogue'
import { jobConfig } from '../server/config'

const { db, close } = await openDb()
const SEED = jobConfig().NUTRITION_SEED ?? path.join(process.cwd(), '../../../catalogue/foods')
try {
  await seedCatalogue(db, SEED)
} finally {
  await close()
}
