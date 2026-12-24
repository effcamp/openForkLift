// "Correct it": a person's own version of a catalogue food (foods.copy_of). There is then one food with
// one set of numbers: search leaves the original out, a barcode finds the version first, and all that
// hung on the original moves to it. Deleted, it hands everything back. Days logged keep their numbers
// either way: an entry has its own copy of them, and only which food it is about changes.
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { foods, savedMeals } from '@/db/schema'
import type { Serving } from '@/lib/nutrients/calc'
import { weighed } from '@forklift/core/food-volume'
import { withFood } from '../recipes/ingredients'
import type { Food } from './service'
import { searchKey } from './text'
import { volumeWeightOf } from './volume'

/** The catalogue foods this person has a version of their own of. */
export async function corrected(db: Db, userId: string): Promise<string[]> {
  const rows = await db.select({ id: foods.copyOf }).from(foods).where(and(eq(foods.source, 'user'), eq(foods.createdBy, userId), isNotNull(foods.copyOf)))
  return rows.flatMap((r) => r.id ?? [])
}

/**
 * The food an id is about for this person: their version of it, where they have one. A phone that was
 * offline, or did not hear that its correction arrived, still names the original.
 */
export async function standsFor(db: Db, userId: string, id: string): Promise<string> {
  if (!z.uuid().safeParse(id).success) return id
  const [mine] = await db.select({ id: foods.id }).from(foods).where(and(eq(foods.copyOf, id), eq(foods.createdBy, userId))).limit(1)
  return mine?.id ?? id
}

/** What a version is found by, and its name in the diary: all the original's names, unless it was given another. */
export const foundLike = (original: Food, { name, brand }: { name: string; brand?: string | null }) => {
  const same = name === original.name
  const key = searchKey(name, brand)
  return {
    names: same ? original.names : {},
    sameAs: original.sameAs,
    searchText: original.searchText.startsWith(key) ? original.searchText : `${key} ${original.searchText}`.slice(0, 2000),
  }
}

/** Saved meals count with a version as it is now, as recipes do; one that is deleted leaves them the numbers it had. */
export async function mealsWith(tx: Db, userId: string, food: Food, as = food.id) {
  const said = await volumeWeightOf(tx, userId, food.id, food.copyOf)
  for (const m of await tx.select().from(savedMeals).where(eq(savedMeals.userId, userId)))
    if (m.items.some((i) => i.foodId === food.id || i.foodId === food.copyOf))
      await tx
        .update(savedMeals)
        .set({ items: m.items.map((i) => (i.foodId === food.id || i.foodId === food.copyOf ? { ...withFood(i, weighed(food, said)), name: food.names.en ?? food.name, foodId: as } : i)) })
        .where(eq(savedMeals.id, m.id))
}

/** What a person has once per food, and what else makes it one: moved unless it is there already. */
const ONCE_PER_FOOD = [
  ['favourite_foods', null],
  ['pantry_items', null],
  ['food_notes', null],
  ['volume_weights', null],
  ['food_names', null],
  ['food_pictures', 'hash'],
  ['user_servings', 'label'],
] as const

/** All that is about one food becomes about another, but saved meals (`mealsWith`). Recipes are left to the caller when `recipes` is false. */
export async function moveFood(tx: Db, userId: string, from: string, to: string, { recipes = true } = {}) {
  for (const [name, also] of ONCE_PER_FOOD) {
    const table = sql`nutrition.${sql.identifier(name)}`
    const same = also ? sql`and y.${sql.identifier(also)} = x.${sql.identifier(also)}` : sql``
    await tx.execute(sql`update ${table} x set food_id = ${to} where x.user_id = ${userId} and x.food_id = ${from}
      and not exists (select 1 from ${table} y where y.user_id = x.user_id and y.food_id = ${to} ${same})`)
    await tx.execute(sql`delete from ${table} where user_id = ${userId} and food_id = ${from}`)
  }
  await tx.execute(sql`update nutrition.diary_entries set food_id = ${to} where user_id = ${userId} and food_id = ${from}`)
  // a recipe goes by a food of one's own as it is now (recipes/ingredients.ts): it is corrected too
  if (recipes)
    await tx.execute(sql`update nutrition.recipe_ingredients i set food_id = ${to} from nutrition.recipes r
      where r.id = i.recipe_id and r.user_id = ${userId} and i.food_id = ${from}`)
}

/** Portions with ids: one the food had before, by name or by size, keeps its own, so what was logged with it is found again. */
export function portionsOf(portions: Omit<Serving, 'id'>[], before: readonly Serving[] = []): Serving[] {
  const left = [...before]
  const take = (same: (b: Serving) => boolean) => {
    const at = left.findIndex(same)
    return at < 0 ? undefined : left.splice(at, 1)[0].id
  }
  const kept = portions.map((s) => take((b) => b.quantity === s.quantity && b.unit === s.unit && b.label === s.label))
  const ids = portions.map((s, i) => kept[i] ?? take((b) => b.label === s.label || (b.quantity === s.quantity && b.unit === s.unit)))
  const used = new Set([...ids, ...before.map((b) => b.id)])
  let n = 1
  return portions.map((s, i) => {
    let id = ids[i]
    while (!id) {
      const next = `s${n++}`
      if (!used.has(next)) id = next
    }
    return { id, ...s }
  })
}
