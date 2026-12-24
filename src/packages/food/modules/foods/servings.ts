// A person's own portions of a food ("my scoop", "my bowl"). They live next to the catalogue record,
// so editing one never changes the food for anybody else. In a diary entry they travel inside the
// snapshot like any other serving (id "u-<uuid>"), so old entries keep working after a delete.
import { weighed } from '@forklift/core/food-volume'
import { and, asc, count, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { userServings } from '@/db/schema'
import type { Serving } from '@/lib/nutrients/calc'
import { HttpError } from '@/server/http'
import { getFood } from './service'
import { volumeWeightOf } from './volume'
import type { userServingSchema } from '@forklift/contract/food/schemas'

export const MAX_PER_FOOD = 10

export interface MyServing extends Serving {
  foodId: string
}

const toServing = (r: typeof userServings.$inferSelect): MyServing => ({ id: `u-${r.id}`, foodId: r.foodId, label: r.label, quantity: r.quantity, unit: r.unit })

export async function listMyServings(db: Db, userId: string, foodId?: string): Promise<MyServing[]> {
  const where = foodId ? and(eq(userServings.userId, userId), eq(userServings.foodId, foodId)) : eq(userServings.userId, userId)
  const rows = await db.select().from(userServings).where(where).orderBy(asc(userServings.createdAt))
  return rows.map(toServing)
}

export async function addMyServing(db: Db, userId: string, input: z.infer<typeof userServingSchema>): Promise<MyServing> {
  // 404 unless this person can see the food
  const food = weighed(await getFood(db, userId, input.foodId), await volumeWeightOf(db, userId, input.foodId))
  if (input.unit === 'ml' && food.basisUnit === 'g' && !food.density) throw new HttpError(400, 'unit_mismatch', 'This food is measured by weight')
  if (input.unit === 'g' && food.basisUnit === 'ml' && !food.density) throw new HttpError(400, 'unit_mismatch', 'This food is measured by volume')
  const [{ n }] = await db.select({ n: count() }).from(userServings).where(and(eq(userServings.userId, userId), eq(userServings.foodId, input.foodId), ne(userServings.label, input.label)))
  if (n >= MAX_PER_FOOD) throw new HttpError(409, 'too_many', `At most ${MAX_PER_FOOD} portions per food`)
  // the same name again replaces the old size: "my bowl" got bigger
  const [row] = await db
    .insert(userServings)
    .values({ userId, foodId: input.foodId, label: input.label, quantity: input.quantity, unit: input.unit })
    .onConflictDoUpdate({ target: [userServings.userId, userServings.foodId, userServings.label], set: { quantity: input.quantity, unit: input.unit } })
    .returning()
  return toServing(row)
}

export async function removeMyServing(db: Db, userId: string, id: string) {
  const uuid = id.replace(/^u-/, '')
  if (!z.uuid().safeParse(uuid).success) throw new HttpError(404, 'not_found', 'Portion not found')
  const r = await db.delete(userServings).where(and(eq(userServings.id, uuid), eq(userServings.userId, userId))).returning({ id: userServings.id })
  if (!r.length) throw new HttpError(404, 'not_found', 'Portion not found')
}

/** The food's own servings plus this person's, for snapshots and unit pickers. */
export function withMyServings<T extends { servings: Serving[] }>(snapshot: T, mine: MyServing[]): T {
  if (!mine.length) return snapshot
  const own = mine.map(({ foodId: _f, ...s }) => s)
  return { ...snapshot, servings: [...snapshot.servings.filter((s) => !s.id.startsWith('u-')), ...own] }
}
