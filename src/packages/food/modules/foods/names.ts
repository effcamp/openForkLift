// A person's own names for a food, as their notes and portions: beside the shared record, which never changes and
// keeps its real name. The rule for what a search says is @forklift/core/food-names, which the app goes by too.
// They are few, so a search reads all of the person's and works out in code which foods they mean; the
// catalogue's query (service.ts) is only told those ids.
import { calledBy, hasRest, nameKey, NAMES_PER_FOOD, tidyNames, type Called } from '@forklift/core/food-names'
import { and, asc, count, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { foodNames, foods } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { foodNamesInput } from '@forklift/contract/food/schemas'
import type { FoodNames, SameName } from '@forklift/contract/food/types'
import { getFood } from './service'

/** So that reading them all stays nothing beside the search itself. */
export const NAMED_FOODS = 1000

const mine = (db: Db, userId: string) => db.select({ foodId: foodNames.foodId, names: foodNames.names }).from(foodNames).where(eq(foodNames.userId, userId))

/** Every food this person named, with its real name: another food with the same one is told by it. One hidden as a duplicate is not found, so its names rest. */
export async function listNames(db: Db, userId: string): Promise<FoodNames[]> {
  return db
    .select({ foodId: foodNames.foodId, names: foodNames.names, name: foods.name, brand: foods.brand })
    .from(foodNames)
    .innerJoin(foods, eq(foods.id, foodNames.foodId))
    .where(and(eq(foodNames.userId, userId), isNull(foods.duplicateOf)))
    .orderBy(asc(foodNames.updatedAt), foodNames.foodId)
}

/**
 * The foods a search says by a name of this person's own. `line`: the search is a line of text, where `q` is what is
 * left of it. Its first food is taken, so there a name has to be said whole.
 */
export async function namedLike(db: Db, userId: string, q: string | undefined, line?: string): Promise<Map<string, Called>> {
  const found = new Map<string, Called>()
  if (!q) return found
  for (const { foodId, names } of await mine(db, userId)) {
    const c = calledBy(names, q, line)
    if (c && (c.said || line === undefined)) found.set(foodId, c)
  }
  // "big chickpeas": the food itself has to be big
  const open = [...found].filter(([, c]) => c.rest.length).map(([id]) => id)
  if (open.length)
    for (const f of await db.select({ id: foods.id, text: foods.searchText }).from(foods).where(inArray(foods.id, open))) {
      const c = found.get(f.id)
      if (c && !hasRest(c, f.text)) found.delete(f.id)
    }
  return found
}

/** The other foods of this person's that have one of these names too. */
export async function sameNames(db: Db, userId: string, foodId: string, names: readonly string[]): Promise<SameName[]> {
  if (!names.length) return []
  const keys = new Map(names.map((n) => [nameKey(n), n]))
  const others = (await mine(db, userId)).filter((o) => o.foodId !== foodId)
  const same = others.flatMap((o) => o.names.flatMap((n) => (keys.has(nameKey(n)) ? [{ id: o.foodId, called: n }] : [])))
  if (!same.length) return []
  const rows = await db.select({ id: foods.id, name: foods.name, brand: foods.brand }).from(foods).where(and(inArray(foods.id, same.map((s) => s.id)), isNull(foods.duplicateOf)))
  return same.flatMap((s) => rows.filter((f) => f.id === s.id).map((f) => ({ ...f, called: s.called })))
}

/** All the names of a food, in place of the ones before; none takes them away. */
export async function setNames(db: Db, userId: string, { foodId, names: given }: z.infer<typeof foodNamesInput>): Promise<string[]> {
  await getFood(db, userId, foodId) // 404 unless this person can see the food
  const names = tidyNames(given)
  if (names.length > NAMES_PER_FOOD) throw new HttpError(422, 'too_many', `At most ${NAMES_PER_FOOD} names per food`)
  if (!names.length) {
    await db.delete(foodNames).where(and(eq(foodNames.userId, userId), eq(foodNames.foodId, foodId)))
    return []
  }
  const [{ n }] = await db.select({ n: count() }).from(foodNames).where(and(eq(foodNames.userId, userId), ne(foodNames.foodId, foodId)))
  if (n >= NAMED_FOODS) throw new HttpError(422, 'too_many', `At most ${NAMED_FOODS} foods with a name of your own`)
  await db
    .insert(foodNames)
    .values({ userId, foodId, names })
    .onConflictDoUpdate({ target: [foodNames.userId, foodNames.foodId], set: { names, updatedAt: new Date() } })
  return names
}

/** The names as they are now, held until the save is done, so that nobody changes them in between. */
export async function heldNames(tx: Db, userId: string, foodId: string): Promise<string[]> {
  // a row to hold, also for the first name
  await tx.insert(foodNames).values({ userId, foodId, names: [] }).onConflictDoNothing()
  const [row] = await tx.select({ names: foodNames.names }).from(foodNames).where(and(eq(foodNames.userId, userId), eq(foodNames.foodId, foodId))).for('update')
  return row.names
}
