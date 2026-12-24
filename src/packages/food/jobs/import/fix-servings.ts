// Puts right the Open Food Facts products stored before a serving kept the unit of its label (#575): a
// serving of 125 ml on a pack in grams was saved as 125 g, and values per 100 ml as per 100 g. What it takes
// is kept with every food: the label's words ("1/2 cup (125 ml)"), its size, the pack's unit and the values.
//
// The API runs it once, when it starts (build.mjs). Only the shared catalogue is changed: what was logged has
// its own copy of the numbers, and so have recipes. A person's own version of a product is theirs and stays,
// and a food in use is not measured in another unit from one day to the next (modules/foods/inUse.ts).
import { and, asc, eq, gt, lt, min, sql } from 'drizzle-orm'
import type { Db } from '../../db'
import { foods, importRuns } from '../../db/schema'
import { changesUnit, inUse } from '../../modules/foods/inUse'
import { fitServing } from '../../modules/sources/serving'
import { finishRun, reason, startRun } from './lib'

const NAME = 'fix/off-serving-units'
type Row = Pick<typeof foods.$inferSelect, 'id' | 'servings' | 'basisUnit' | 'nutrients' | 'nutrientFlags' | 'packageUnit' | 'qualityFlags' | 'density' | 'defaultServingId'>

/** What is different about a stored product now, or null. */
export function refit(f: Row) {
  const [s, ...more] = f.servings
  if (!s || more.length || s.id !== 'serving' || s.unit === 'serving' || f.basisUnit === 'serving') return null
  const per = f.qualityFlags.includes('per_serving_only') ? 'serving' : null
  const now = fitServing({ label: s.label, quantity: s.quantity, pack: f.packageUnit ?? f.basisUnit, nutrients: f.nutrients, flags: f.nutrientFlags, per })
  const { basisUnit, defaultServingId } = now
  const density = f.density ?? now.density
  if (now.servings[0]?.unit === s.unit && basisUnit === f.basisUnit && density === f.density && defaultServingId === f.defaultServingId) return null
  return { servings: now.servings, basisUnit, density, defaultServingId }
}

/** Runs once per database; answers how many it changed, or null when it was done before. */
export async function fixServings(db: Db, size = 1000): Promise<number | null> {
  const [done] = await db.select({ id: importRuns.id }).from(importRuns).where(and(eq(importRuns.fileName, NAME), eq(importRuns.status, 'done'))).limit(1)
  if (done) return null
  const run = await startRun(db, 'off', NAME, null)
  // What came in since the first try was read with all Open Food Facts says, of which a stored food has only a part.
  const [first] = await db.select({ at: min(importRuns.startedAt) }).from(importRuns).where(eq(importRuns.fileName, NAME))
  const old = and(eq(foods.source, 'off'), lt(foods.importedAt, first?.at ?? new Date()))
  const stats = { read: 0, written: 0, kept: 0 }
  try {
    for (let after = '00000000-0000-0000-0000-000000000000'; ; ) {
      const { id, servings, basisUnit, nutrients, nutrientFlags, packageUnit, qualityFlags, density, defaultServingId } = foods
      const rows = await db
        .select({ id, servings, basisUnit, nutrients, nutrientFlags, packageUnit, qualityFlags, density, defaultServingId })
        .from(foods)
        .where(and(old, gt(foods.id, after), sql`jsonb_array_length(${foods.servings}) = 1`))
        .orderBy(asc(foods.id))
        .limit(size)
      stats.read += rows.length
      const other = rows.flatMap((row) => {
        const now = refit(row)
        return now ? [{ row, now }] : []
      })
      const used = await inUse(db, other.flatMap(({ row, now }) => (changesUnit(row, now) ? [row.id] : [])))
      for (const { row, now } of other) {
        if (used.has(row.id)) {
          stats.kept++
          continue
        }
        // Without its date the next import of the country's products reads it anew, with all that Open Food Facts says.
        await db.update(foods).set({ ...now, sourceUpdatedAt: null, updatedAt: new Date() }).where(and(old, eq(foods.id, row.id)))
        stats.written++
      }
      if (rows.length < size) break
      after = rows[rows.length - 1].id
    }
  } catch (e) {
    await finishRun(db, run, stats, reason(e))
    throw e
  }
  await finishRun(db, run, stats)
  return stats.written
}
