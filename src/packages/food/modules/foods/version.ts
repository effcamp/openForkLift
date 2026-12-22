// "Correct it": a person's own version of a catalogue food (foods.copy_of). There is then one food with
// one set of numbers: search leaves the original out, a barcode finds the version first, and all that
// hung on the original moves to it. Deleted, it hands everything back. Days logged keep their numbers
// either way: an entry has its own copy of them, and only which food it is about changes.
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { foods, savedMeals } from '@/db/schema'
import type { Serving } from '@/lib/nutrients/calc'

/** The catalogue foods this person has a version of their own of. */
export async function corrected(db: Db, userId: string): Promise<string[]> {
  const rows = await db.select({ id: foods.copyOf }).from(foods).where(and(eq(foods.source, 'user'), eq(foods.createdBy, userId), isNotNull(foods.copyOf)))
  return rows.flatMap((r) => r.id ?? [])
}

/** What a person has once per food, and what else makes it one: moved unless it is there already. */
const ONCE_PER_FOOD = [
  ['favourite_foods', null],
  ['pantry_items', null],
  ['food_notes', null],
  ['food_pictures', 'hash'],
  ['user_servings', 'label'],
] as const

/** All that is about one food becomes about another. Recipes are left to the caller when `recipes` is false. */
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
  for (const m of await tx.select().from(savedMeals).where(eq(savedMeals.userId, userId)))
    if (m.items.some((i) => i.foodId === from))
      await tx.update(savedMeals).set({ items: m.items.map((i) => (i.foodId === from ? { ...i, foodId: to } : i)) }).where(eq(savedMeals.id, m.id))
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
