// A catalogue food that somebody uses keeps what its values are of. When an import finds that a product
// in grams is one in millilitres, and nobody knows what a millilitre of it weighs, all that was measured in
// grams could not be worked out any more: "my scoop, 32 g", the 60 g logged every morning. The person can
// still correct the food themselves (version.ts), which says what happens to those.
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { foods } from '@/db/schema'
import type { NormalizedFood } from '../sources/types'

/** Of these foods, the ones somebody logged, cooked with, saved in a meal or named a portion of. */
export async function inUse(db: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `)
  const res = (await db.execute(sql`
    select food_id::text as id from nutrition.diary_entries where food_id in (${list})
    union select food_id::text from nutrition.recipe_ingredients where food_id in (${list})
    union select food_id::text from nutrition.user_servings where food_id in (${list})
    union select i->>'foodId' from nutrition.saved_meals m, jsonb_array_elements(m.items) i where i->>'foodId' in (${list})`)) as unknown as { rows?: { id: string }[] } | { id: string }[]
  return new Set((Array.isArray(res) ? res : (res.rows ?? [])).map((r) => r.id))
}

type Measured = Pick<NormalizedFood, 'basisUnit' | 'servings' | 'defaultServingId' | 'density'>

/** Whether `now` measures a food in ml instead of g or the other way round, with nothing to convert by. Values per serving are no such unit: theirs are of another amount. */
export const changesUnit = (before: Pick<Measured, 'basisUnit'>, now: Measured) =>
  now.basisUnit !== before.basisUnit && now.basisUnit !== 'serving' && before.basisUnit !== 'serving' && !now.density

/** What was read from a source, with the foods in use still measured the way they are stored. */
export async function keepUnitsInUse(db: Db, list: NormalizedFood[]): Promise<NormalizedFood[]> {
  const off = list.filter((f) => f.source === 'off' && !f.density)
  if (!off.length) return list
  const stored = await db.select({ id: foods.id, sourceId: foods.sourceId, basisUnit: foods.basisUnit }).from(foods).where(and(eq(foods.source, 'off'), inArray(foods.sourceId, off.map((f) => f.sourceId))))
  const by = new Map(stored.map((s) => [s.sourceId, s]))
  const other = off.flatMap((f) => {
    const was = by.get(f.sourceId)
    return was && changesUnit(was, f) ? [was] : []
  })
  const used = await inUse(db, other.map((o) => o.id))
  return list.map((f) => {
    const was = f.source === 'off' ? by.get(f.sourceId) : undefined
    if (!was || !used.has(was.id) || !changesUnit(was, f)) return f
    const unit = was.basisUnit
    return { ...f, basisUnit: unit, servings: f.servings.map((s) => ({ ...s, unit })), defaultServingId: f.servings[0]?.id ?? null }
  })
}
