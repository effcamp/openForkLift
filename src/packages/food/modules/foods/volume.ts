// "What does 1/2 cup weigh?": a person's own answer for a food, kept beside it like their portions, so
// the shared catalogue never changes. The rule is @forklift/core/food-volume, which the app goes by too;
// wherever a food becomes something logged or cooked with, `weighed` puts the answer in. An entry then has
// its own copy of it: a new answer changes no day.
import { weighed, densityOf, type VolumeWeight } from '@forklift/core/food-volume'
import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { volumeWeights } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { FoodVolumeWeight } from '@forklift/contract/food/types'
import type { volumeWeightInput } from '@forklift/contract/food/schemas'
import { getFood } from './service'

const { foodId, amount, unit, grams } = volumeWeights
const columns = { foodId, amount, unit, grams }

export async function listVolumeWeights(db: Db, userId: string): Promise<FoodVolumeWeight[]> {
  return db.select(columns).from(volumeWeights).where(eq(volumeWeights.userId, userId)).orderBy(volumeWeights.updatedAt)
}

/** What was said of these foods, by their ids. */
export async function volumeWeightsOf(db: Db, userId: string, ids: string[]): Promise<Map<string, VolumeWeight>> {
  if (!ids.length) return new Map()
  const rows = await db.select(columns).from(volumeWeights).where(and(eq(volumeWeights.userId, userId), inArray(foodId, ids)))
  return new Map(rows.map(({ foodId: id, ...w }) => [id, w]))
}

/** What was said of a food: of the first of these ids that has an answer. */
export async function volumeWeightOf(db: Db, userId: string, ...ids: (string | null)[]): Promise<VolumeWeight | null> {
  const known = ids.filter((id) => id !== null)
  const by = await volumeWeightsOf(db, userId, known)
  return known.map((id) => by.get(id)).find((w) => w !== undefined) ?? null
}

/** Keeps the answer, in place of an earlier one; without grams it is forgotten. The food's density by it. */
export async function setVolumeWeight(db: Db, userId: string, { foodId: id, grams: g, ...volume }: z.infer<typeof volumeWeightInput>): Promise<number | null> {
  const food = await getFood(db, userId, id) // 404 unless this person can see the food
  if (g === null) {
    await db.delete(volumeWeights).where(and(eq(volumeWeights.userId, userId), eq(foodId, id)))
    return null
  }
  const said = { ...volume, grams: g }
  if (food.basisUnit === 'serving') throw new HttpError(400, 'unit_mismatch', 'The values of this food are per serving only')
  if (densityOf(said) === null) throw new HttpError(422, 'implausible_weight', 'No food weighs that')
  await db
    .insert(volumeWeights)
    .values({ userId, foodId: id, ...said })
    .onConflictDoUpdate({ target: [volumeWeights.userId, volumeWeights.foodId], set: { ...said, updatedAt: new Date() } })
  return weighed(food, said).density
}
