// What a recipe's ingredients count with. Each keeps a copy of its food (`snapshot`), so that the recipe
// still has its name and numbers once the food is deleted. While the food is there and is one of this
// person's own, the recipe goes by the food as it is now: a corrected label is right in every recipe,
// also in one saved before. What was logged has its own copy (diary/snapshot.ts) and never changes.
import { weighed } from '@forklift/core/food-volume'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { diaryEntries, foods, recipeIngredients, recipes, type FoodSnapshot } from '@/db/schema'
import { canMeasure, equivalentAmount } from '@/lib/nutrients/calc'
import { HttpError } from '@/server/http'
import { getFood, type Food } from '../foods/service'
import { volumeWeightOf, volumeWeightsOf } from '../foods/volume'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'

export type RecipeIngredient = typeof recipeIngredients.$inferSelect
type Portion = Pick<RecipeIngredient, 'amount' | 'unit'>

const fits = (s: FoodSnapshot, { amount, unit }: Portion): boolean => canMeasure(basisFromSnapshot(s), { amount, unit })

/** Whether a portion means the same in both copies of a food: a corrected size does, another portion under its id does not. */
const samePortion = (was: FoodSnapshot, now: FoodSnapshot, unit: string): boolean => {
  if (!unit.startsWith('serving:')) return true
  const [a, b] = [was, now].map((s) => s.servings.find((x) => `serving:${x.id}` === unit))
  return a?.label === b?.label || (a?.quantity === b?.quantity && a?.unit === b?.unit)
}

/** Whether a portion of the catalogue's food is in ml now and was in g, or the other way: "1/2 cup" was taken as 125 g. */
const otherUnit = (was: FoodSnapshot, now: FoodSnapshot, unit: string): boolean => {
  const [a, b] = [was, now].map((s) => s.servings.find((x) => `serving:${x.id}` === unit))
  return !!a && !!b && a.unit !== b.unit
}

/**
 * The ingredient with its food as it is now. When the portion it was measured in is another one now or
 * gone, by what it weighed; when the food cannot be measured that way any more (from g to ml), as it was.
 */
export function withFood<T extends Portion & { snapshot: FoodSnapshot }>(i: T, food: Food): T {
  const snapshot = snapshotFromFood(food)
  if (samePortion(i.snapshot, snapshot, i.unit) && fits(snapshot, i)) return { ...i, snapshot }
  const was = equivalentAmount(basisFromSnapshot(i.snapshot), i)
  const portion = was && { amount: was.quantity, unit: was.unit }
  return portion && fits(snapshot, portion) ? { ...i, ...portion, snapshot } : i
}

/** Ingredients as they are now: this person's own foods with their corrections. */
export async function currentIngredients(db: Db, userId: string, list: RecipeIngredient[]): Promise<RecipeIngredient[]> {
  const ids = [...new Set(list.flatMap((i) => i.foodId ?? []))]
  if (!ids.length) return list
  const said = await volumeWeightsOf(db, userId, ids)
  const own = await db.select().from(foods).where(and(inArray(foods.id, ids), eq(foods.source, 'user'), eq(foods.createdBy, userId)))
  const by = new Map(own.map((f) => [f.id, f]))
  return list.map((i) => {
    const [food, weight] = [by.get(i.foodId ?? ''), said.get(i.foodId ?? '')]
    return food ? withFood(i, weighed(food, weight)) : weight ? { ...i, snapshot: weighed(i.snapshot, weight) } : i
  })
}

/** A food that is about to be deleted leaves its recipes the numbers it has now, and `to`, the food it stood in for. */
export async function leaveRecipes(tx: Db, food: Food, to: string | null = null) {
  const said = food.createdBy ? await volumeWeightOf(tx, food.createdBy, food.id, food.copyOf) : null
  for (const i of await tx.select().from(recipeIngredients).where(eq(recipeIngredients.foodId, food.id))) {
    const { amount, unit, snapshot } = withFood(i, weighed(food, said))
    await tx.update(recipeIngredients).set({ foodId: to, amount, unit, snapshot }).where(eq(recipeIngredients.id, i.id))
  }
}

/** The copies this person's recipes, recipes they logged differently and their days have of a food, newest first. */
async function keptCopies(db: Db, userId: string, foodId: string): Promise<FoodSnapshot[]> {
  const rows = await db
    .select({ snapshot: recipeIngredients.snapshot })
    .from(recipeIngredients)
    .innerJoin(recipes, eq(recipes.id, recipeIngredients.recipeId))
    .where(and(eq(recipes.userId, userId), sql`${recipeIngredients.snapshot}->>'foodId' = ${foodId}`))
    .orderBy(desc(recipes.updatedAt))
    .limit(20)
  const holds = JSON.stringify({ made: { ingredients: [{ snapshot: { foodId } }] } })
  const entries = await db
    .select({ snapshot: diaryEntries.snapshot })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), sql`${diaryEntries.snapshot} @> ${holds}::jsonb`))
    .orderBy(desc(diaryEntries.createdAt))
    .limit(20)
  const made = entries.flatMap((e) => e.snapshot.made?.ingredients ?? []).map((i) => i.snapshot)
  const days = await db
    .select({ snapshot: diaryEntries.snapshot })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), sql`${diaryEntries.snapshot}->>'foodId' = ${foodId}`))
    .orderBy(desc(diaryEntries.createdAt))
    .limit(20)
  return [...rows.map((r) => r.snapshot), ...made.filter((s) => s.foodId === foodId), ...days.map((d) => d.snapshot)]
}

/**
 * The food to put in a recipe, as a copy. When the food was deleted since (`foodId` is null then), or can
 * no longer be measured in that unit, it is the copy the recipe has of it (`held`), or another of theirs.
 */
export async function ingredientFood(
  db: Db,
  userId: string,
  want: Portion & { foodId: string },
  held: readonly FoodSnapshot[],
): Promise<{ foodId: string | null; snapshot: FoodSnapshot }> {
  let live: Food | null = null
  let gone: unknown
  try {
    live = weighed(await getFood(db, userId, want.foodId), await volumeWeightOf(db, userId, want.foodId))
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e
    gone = e
  }
  const now = live && { foodId: live.id, snapshot: snapshotFromFood(live) }
  const right = (s: FoodSnapshot) => s.foodId === want.foodId && fits(s, want)
  if (now && fits(now.snapshot, want)) {
    // a recipe that is renamed keeps the numbers it shows; one's own food it follows anyway (`withFood`)
    const was = now.snapshot.source === 'user' ? undefined : held.find((s) => right(s) && otherUnit(s, now.snapshot, want.unit))
    return was ? { ...now, snapshot: was } : now
  }
  const snapshot = held.find(right) ?? (await keptCopies(db, userId, want.foodId)).find(right)
  if (snapshot) return { foodId: live?.id ?? null, snapshot }
  if (now) return now // the caller says why the unit does not fit
  throw gone
}
