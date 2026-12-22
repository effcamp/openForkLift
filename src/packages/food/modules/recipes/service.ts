// Recipes: nutrition calculated from ingredients, never typed in.

import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { recipeIngredients, recipes, type FoodSnapshot } from '@/db/schema'
import { computeRecipe, nutrientsFor, type RecipeResult } from '@/lib/nutrients/calc'
import { HttpError, notFound } from '@/server/http'
import { fetchPublicText } from '@/server/publicFetch'
import { parseIngredientLine, recipeFromHtml } from '@/lib/import/recipe'
import { matchLine } from '../foods/match'
import { basisFromSnapshot } from '../diary/snapshot'
import { currentIngredients, ingredientFood, type RecipeIngredient } from './ingredients'
import type { recipeSchema } from '@forklift/contract/food/schemas'

export type Recipe = typeof recipes.$inferSelect

async function buildIngredients(db: Db, userId: string, recipeId: string, list: z.infer<typeof recipeSchema>['ingredients'], held: readonly FoodSnapshot[] = []) {
  const rows = []
  for (const [i, ing] of list.entries()) {
    const { foodId, snapshot } = await ingredientFood(db, userId, ing, held)
    // validates the unit against this food (throws ConversionError -> 422)
    nutrientsFor(basisFromSnapshot(snapshot), { amount: ing.amount, unit: ing.unit })
    rows.push({ recipeId, position: i, foodId, amount: ing.amount, unit: ing.unit, snapshot })
  }
  return rows
}

export function recipeNutrition(r: Recipe, ings: RecipeIngredient[]): RecipeResult {
  return computeRecipe(
    ings.map((i) => ({ food: basisFromSnapshot(i.snapshot), quantity: { amount: i.amount, unit: i.unit } })),
    { servings: r.servings, cookedWeightG: r.cookedWeightG },
  )
}

export async function createRecipe(db: Db, userId: string, input: z.infer<typeof recipeSchema>) {
  return db.transaction(async (tx) => insertRecipe(tx as unknown as Db, userId, input))
}

/** The recipe and its ingredients, inside a transaction the caller holds. */
export async function insertRecipe(tx: Db, userId: string, input: z.infer<typeof recipeSchema>) {
  const [r] = await tx
    .insert(recipes)
    .values({ userId, name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null, notes: input.notes ?? null })
    .returning()
  await tx.insert(recipeIngredients).values(await buildIngredients(tx, userId, r.id, input.ingredients))
  return r
}

export async function updateRecipe(db: Db, userId: string, id: string, input: z.infer<typeof recipeSchema>) {
  const before = await getOwnRecipe(db, userId, id)
  // the rows are written anew, but only a food that was not in it yet was used now
  const held = before.ingredients.map((i) => i.snapshot)
  const since = new Map(before.ingredients.map((i) => [i.snapshot.foodId, i.createdAt]))
  return db.transaction(async (tx) => {
    const [r] = await tx
      .update(recipes)
      .set({ name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null, notes: input.notes ?? null, updatedAt: new Date() })
      .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
      .returning()
    await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id))
    const rows = await buildIngredients(tx as unknown as Db, userId, id, input.ingredients, held)
    await tx.insert(recipeIngredients).values(rows.map((i) => ({ ...i, createdAt: since.get(i.snapshot.foodId) })))
    return r
  })
}

export async function getOwnRecipe(db: Db, userId: string, id: string): Promise<{ recipe: Recipe; ingredients: RecipeIngredient[] }> {
  if (!z.uuid().safeParse(id).success) throw notFound('recipe')
  const [recipe] = await db.select().from(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId))).limit(1)
  if (!recipe) throw notFound('recipe')
  const ingredients = await db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, id)).orderBy(asc(recipeIngredients.position))
  return { recipe, ingredients: await currentIngredients(db, userId, ingredients) }
}

export async function listRecipes(db: Db, userId: string) {
  const rs = await db.select().from(recipes).where(eq(recipes.userId, userId)).orderBy(desc(recipes.updatedAt))
  if (!rs.length) return []
  const rows = await db.select().from(recipeIngredients).where(inArray(recipeIngredients.recipeId, rs.map((r) => r.id)))
  const ings = await currentIngredients(db, userId, rows)
  return rs.map((r) => {
    const own = ings.filter((i) => i.recipeId === r.id).sort((a, b) => a.position - b.position)
    return recipeDto(r, own)
  })
}

export async function deleteRecipe(db: Db, userId: string, id: string) {
  await getOwnRecipe(db, userId, id)
  await db.delete(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
}

export function recipeDto(r: Recipe, ings: RecipeIngredient[]) {
  const n = recipeNutrition(r, ings)
  return {
    ...r,
    ingredients: ings.map((i) => ({ id: i.id, foodId: i.foodId, amount: i.amount, unit: i.unit, name: i.snapshot.name, brand: i.snapshot.brand, snapshot: i.snapshot })),
    nutrition: { total: n.total, perServing: n.perServing, flags: n.flags, missing: n.missing, rawWeightG: n.rawWeightG, weightG: n.weightG },
  }
}

/** A recipe frozen as a loggable snapshot (per 100 g if its weight is known, else per portion). */
export function snapshotFromRecipe(r: Recipe, ings: RecipeIngredient[]): FoodSnapshot {
  const n = recipeNutrition(r, ings)
  return {
    foodId: null,
    recipeId: r.id,
    source: 'recipe',
    sourceId: r.id,
    name: r.name,
    brand: null,
    basisUnit: n.basis.basisUnit,
    nutrients: n.basis.nutrients,
    flags: n.basis.flags ?? {},
    density: null,
    servings: n.basis.servings ?? [],
    defaultServingId: n.basis.defaultServingId ?? null,
    packageQuantity: null,
    license: null,
    attribution: 'Recipe calculated from its ingredients',
    capturedFrom: r.updatedAt.toISOString(),
  }
}

/** The same for a recipe made differently this time: `made` keeps what went in, to change it again. */
export async function snapshotFromMade(db: Db, userId: string, of: Pick<FoodSnapshot, 'name' | 'recipeId' | 'made'>, input: Pick<z.infer<typeof recipeSchema>, 'servings' | 'cookedWeightG' | 'ingredients'>): Promise<FoodSnapshot> {
  const id = of.recipeId ?? ''
  const cookedWeightG = input.cookedWeightG ?? null
  const now = new Date()
  const held = of.made?.ingredients.map((i) => i.snapshot)
  const ings = (await buildIngredients(db, userId, id, input.ingredients, held)).map((i) => ({ ...i, id: '', createdAt: now }))
  const recipe = { id, userId, name: of.name, servings: input.servings, cookedWeightG, notes: null, createdAt: now, updatedAt: now }
  return {
    ...snapshotFromRecipe(recipe, ings),
    recipeId: of.recipeId ?? null,
    sourceId: of.recipeId ?? null,
    made: {
      servings: input.servings,
      cookedWeightG,
      ingredients: ings.map((i) => ({ foodId: i.foodId, amount: i.amount, unit: i.unit, name: i.snapshot.name, brand: i.snapshot.brand, snapshot: i.snapshot })),
    },
  }
}

// ------------------------------------------------------------- import --

/**
 * A recipe page turned into a draft: each ingredient line matched to a food from the catalogue with
 * an amount the food understands. Lines we cannot place stay in the list for the person to pick.
 * Nothing is saved here; the editor shows the draft and saves it like any recipe.
 */
export async function importRecipeFromUrl(db: Db, userId: string, url: string) {
  const page = await fetchPublicText(url)
  const draft = recipeFromHtml(page.text, page.url)
  if (!draft) throw new HttpError(422, 'no_recipe', 'No recipe found on that page')
  const ingredients = []
  for (const line of draft.ingredients) ingredients.push(await matchLine(db, userId, line))
  return { name: draft.name, servings: draft.servings, url: draft.url, ingredients }
}

const INGREDIENTS = /^ingredients\s*[：:]?$/i
const HEADING = /[：:]\s*$|^ingredients$/i
const YIELD = /^(?:serves|servings|makes|yields?|portions)\b\D{0,12}?(\d+)(?!\d|\s*-?\s*(?:inch|in\b|cm|mm|"|″|g\b|kg|ml|oz|lb))|^(\d+)\s+(?:servings|portions)$/i
const BULLET = /^\s*(?:[-–•*·▢□☐]|\d+(?:[)、．）]|\.(?!\d)))\s*/ // "1. oats", not "1.5 cups oats"

/**
 * What a pasted recipe says besides its ingredients: for how many it is, and its name. The name is a first line
 * set apart from the list, by "Ingredients" or the portions below it, or by an empty line where the list itself
 * has none between its lines; `text` is the rest.
 */
export function pastedHead(text: string): { name: string; servings: number | null; text: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  let servings: number | null = null
  const rest = lines.filter((l) => {
    const m = YIELD.exec(l)
    const n = Number(m?.[1] ?? m?.[2])
    if (!m || !(n > 0 && n <= 100)) return true
    servings ??= n
    return false
  })
  const first = lines.findIndex(Boolean)
  const title = lines[first] ?? ''
  const next = lines[first + 1]
  const list = lines.slice(first + 2)
  const apart = next !== undefined && (INGREDIENTS.test(next) || YIELD.test(next) || (!next && list.some((l, i) => l && list[i + 1])))
  const named = apart && rest.includes(title) && !BULLET.test(title) && !HEADING.test(title) && title.length <= 120 && parseIngredientLine(title).amount === null
  return { name: named ? title : '', servings, text: (named ? rest.slice(rest.indexOf(title) + 1) : rest).join('\n') }
}

/** Lines out of a pasted list: bullets, numbering and headings like "For the sauce:" dropped. */
export function pastedLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(BULLET, '').trim())
    // A single Han character is a whole ingredient (盐, 油, 糖); headings with either colon are not.
    .filter((l) => (l.length > 1 || /^[㐀-鿿豈-﫿]$/.test(l)) && l.length <= 200 && !HEADING.test(l))
    .slice(0, 60)
}

/** A pasted ingredient list in, the same draft as from a link. */
export async function importRecipeFromText(db: Db, userId: string, text: string) {
  const head = pastedHead(text)
  const lines = pastedLines(head.text)
  if (!lines.length) throw new HttpError(422, 'no_recipe', 'No ingredients in that text')
  const ingredients = []
  for (const line of lines) ingredients.push(await matchLine(db, userId, line))
  return { name: head.name, servings: head.servings, url: null, ingredients }
}
