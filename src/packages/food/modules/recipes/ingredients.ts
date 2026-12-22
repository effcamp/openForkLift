// What a recipe's ingredients count with. Each keeps a copy of its food (`snapshot`), so that the recipe
// still has its name and numbers once the food is deleted. While the food is there and is one of this
// person's own, the recipe goes by the food as it is now: a corrected label is right in every recipe,
// also in one saved before. What was logged has its own copy (diary/snapshot.ts) and never changes.
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { diaryEntries, foods, recipeIngredients, recipes, type FoodSnapshot } from '@/db/schema'
import { equivalentAmount, resolveToBasis } from '@/lib/nutrients/calc'
import { HttpError } from '@/server/http'
import { getFood, type Food } from '../foods/service'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'

export type RecipeIngredient = typeof recipeIngredients.$inferSelect
type Portion = Pick<RecipeIngredient, 'amount' | 'unit'>

const fits = (s: FoodSnapshot, { amount, unit }: Portion): boolean => {
  try {
    resolveToBasis(basisFromSnapshot(s), { amount, unit })
    return true
  } catch {
    return false
  }
}

/**
 * The ingredient with its food as it is now. When the portion it was measured in is gone, by what that
 * weighed; when the food cannot be measured that way any more (from g to ml), as it was.
 */
export function withFood<T extends Portion & { snapshot: FoodSnapshot }>(i: T, food: Food): T {
  const snapshot = snapshotFromFood(food)
  if (fits(snapshot, i)) return { ...i, snapshot }
  const was = equivalentAmount(basisFromSnapshot(i.snapshot), i)
  const portion = was && { amount: was.quantity, unit: was.unit }
  return portion && fits(snapshot, portion) ? { ...i, ...portion, snapshot } : i
}

/** Ingredients as they are now: this person's own foods with their corrections. */
export async function currentIngredients(db: Db, userId: string, list: RecipeIngredient[]): Promise<RecipeIngredient[]> {
  const ids = [...new Set(list.flatMap((i) => i.foodId ?? []))]
  if (!ids.length) return list
  const own = await db.select().from(foods).where(and(inArray(foods.id, ids), eq(foods.source, 'user'), eq(foods.createdBy, userId)))
  const by = new Map(own.map((f) => [f.id, f]))
  return list.map((i) => {
    const food = by.get(i.foodId ?? '')
    return food ? withFood(i, food) : i
  })
}

/** A food that is about to be deleted leaves its recipes the numbers it has now. */
export async function leaveRecipes(tx: Db, food: Food) {
  for (const i of await tx.select().from(recipeIngredients).where(eq(recipeIngredients.foodId, food.id))) {
    const { amount, unit, snapshot } = withFood(i, food)
    await tx.update(recipeIngredients).set({ foodId: null, amount, unit, snapshot }).where(eq(recipeIngredients.id, i.id))
  }
}

/** The copy this person's recipes, or a recipe they logged differently, have of a food that is gone. */
async function keptCopy(db: Db, userId: string, foodId: string): Promise<FoodSnapshot | undefined> {
  const [row] = await db
    .select({ snapshot: recipeIngredients.snapshot })
    .from(recipeIngredients)
    .innerJoin(recipes, eq(recipes.id, recipeIngredients.recipeId))
    .where(and(eq(recipes.userId, userId), sql`${recipeIngredients.snapshot}->>'foodId' = ${foodId}`))
    .limit(1)
  if (row) return row.snapshot
  const holds = JSON.stringify({ made: { ingredients: [{ snapshot: { foodId } }] } })
  const [entry] = await db
    .select({ snapshot: diaryEntries.snapshot })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), sql`${diaryEntries.snapshot} @> ${holds}::jsonb`))
    .orderBy(desc(diaryEntries.createdAt))
    .limit(1)
  return entry?.snapshot.made?.ingredients.find((i) => i.snapshot.foodId === foodId)?.snapshot
}

/**
 * The food to put in a recipe, as a copy; `foodId` is null when it was deleted since: then it is the copy
 * the recipe has of it (`held`), or another one of theirs.
 */
export async function ingredientFood(db: Db, userId: string, id: string, held: readonly FoodSnapshot[]): Promise<{ foodId: string | null; snapshot: FoodSnapshot }> {
  try {
    const food = await getFood(db, userId, id)
    return { foodId: food.id, snapshot: snapshotFromFood(food) }
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e
    const snapshot = held.find((s) => s.foodId === id) ?? (await keptCopy(db, userId, id))
    if (!snapshot) throw e
    return { foodId: null, snapshot }
  }
}
