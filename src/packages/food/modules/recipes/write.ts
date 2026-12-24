// A recipe written by a token (an assistant): shown first, then saved as it was shown. Creating and changing
// are the app's own (service.ts), and a line in words goes through the match that reads a pasted recipe.
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { recipes, type FoodSnapshot } from '@/db/schema'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { ConversionError } from '@/lib/nutrients/units'
import { HttpError, limit, notFound, refusal } from '@/server/http'
import { digestOf, inOrder, savedOrShown } from '@/server/preview'
import { LIMITS } from '@/server/ratelimit'
import { basisFromSnapshot } from '../diary/snapshot'
import { matchLine } from '../foods/match'
import { listMyServings, withMyServings, type MyServing } from '../foods/servings'
import { standsFor } from '../foods/version'
import { ingredientFood } from './ingredients'
import { createRecipe, getOwnRecipe, recipeDto, updateRecipe } from './service'
import type { writeRecipeInput } from '@forklift/contract/food/schemas'
import type { RecipeLine } from '@forklift/contract/food/types'

type Input = z.infer<typeof writeRecipeInput>
type Line = NonNullable<Input['ingredients']>[number]
type Dto = ReturnType<typeof recipeDto>

/** The person's own portion ("my bowl") goes in by its weight, as in the app: a recipe's amounts are in the food's units. */
function inFoodUnits(amount: number, unit: string, mine: readonly MyServing[]) {
  const own = mine.find((s) => unit === `serving:${s.id}`)
  return own ? { amount: Number((amount * own.quantity).toPrecision(6)), unit: own.unit } : { amount, unit }
}

/** A line with its food and amount, or with what is missing: nothing is filled in here. */
async function placeLine(db: Db, userId: string, line: Line, held: readonly FoodSnapshot[], mine: readonly MyServing[]): Promise<RecipeLine> {
  if ('text' in line) {
    const { food, amount, unit } = await matchLine(db, userId, line.text)
    if (!food) return { text: line.text, food: null, amount: null, unit: null, nutrients: {}, problem: 'no food found for this line' }
    if (amount !== null) return { ...(await placeLine(db, userId, { foodId: food.id, amount, unit }, held, mine)), text: line.text }
    const known = withMyServings({ id: food.id, name: food.name, brand: food.brand, servings: food.servings }, mine.filter((s) => s.foodId === food.id))
    return { text: line.text, food: known, amount: null, unit: null, nutrients: {}, problem: 'no amount that this food can be measured in' }
  }
  const foodId = await standsFor(db, userId, line.foodId)
  const own = mine.filter((s) => s.foodId === foodId)
  const portion = inFoodUnits(line.amount, line.unit, own)
  const { snapshot } = await ingredientFood(db, userId, { foodId, ...portion }, held)
  const food = withMyServings({ id: foodId, name: snapshot.name, brand: snapshot.brand, servings: snapshot.servings }, own)
  try {
    return { text: null, food, ...portion, nutrients: nutrientsFor(basisFromSnapshot(snapshot), portion).nutrients, problem: null }
  } catch (e) {
    if (!(e instanceof ConversionError)) throw e
    return { text: null, food, amount: null, unit: null, nutrients: {}, problem: `${line.amount} ${line.unit}: ${e.message}` }
  }
}

const read = async (db: Db, userId: string, id: string) => {
  const r = await getOwnRecipe(db, userId, id)
  return recipeDto(r.recipe, r.ingredients)
}

/** What a person sees before they agree, and the recipe it is a change of: a food corrected or a recipe edited since gives another. */
const shown = (before: Dto | null, r: Dto) =>
  digestOf([
    before && [before.id, before.updatedAt],
    [r.name, r.servings, r.cookedWeightG],
    r.ingredients.map((i) => [i.foodId, i.name, i.brand, i.amount, i.unit]),
    inOrder(r.nutrition.perServing),
  ])

/**
 * Creates a recipe or changes one. A dry run answers what a save would store, and which lines have no place
 * yet; a save needs that dry run's digest, and one with such a line is refused.
 */
export async function writeRecipe(db: Db, userId: string, { id, name, servings, cookedWeightG, ingredients, dryRun, digest: agreed }: Input) {
  if (ingredients?.some((i) => 'text' in i)) limit('recipe-lines', userId, LIMITS.externalLookup)
  return savedOrShown(db, dryRun, async (tx) => {
    if (id) {
      // held until the save is done, so nobody changes it between the look and the write
      const [there] = await tx.select({ id: recipes.id }).from(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId))).for('update')
      if (!there) throw notFound('recipe')
    }
    const before = id ? await read(tx, userId, id) : null
    const list: Line[] = ingredients ?? before!.ingredients.flatMap((i) => {
      const foodId = i.foodId ?? i.snapshot.foodId
      return foodId ? { foodId, amount: i.amount, unit: i.unit } : []
    })
    const held = before?.ingredients.map((i) => i.snapshot) ?? []
    const mine = await listMyServings(tx, userId)
    const lines: RecipeLine[] = []
    for (const [n, line] of list.entries()) {
      try {
        lines.push(await placeLine(tx, userId, line, held, mine))
      } catch (e) {
        // which of them it was, for a caller that sent several
        const r = refusal(e)
        throw r ? new HttpError(r.status, r.code, `Ingredient ${n + 1}: ${r.message}`, r.details) : e
      }
    }
    const open = lines.flatMap((l, n) => (l.problem ? `ingredient ${n + 1} (${l.text ?? l.food?.name}): ${l.problem}` : []))
    if (open.length && !dryRun) throw new HttpError(422, 'unplaced', `Nothing was saved: ${open.join('; ')}`)

    const placed = lines.flatMap(({ food, amount, unit }) => (food && amount !== null && unit !== null ? { foodId: food.id, amount, unit } : []))
    if (!placed.length) return { lines, recipe: null, before, digest: null }
    const body = {
      name: name ?? before!.name,
      servings: servings ?? before!.servings,
      cookedWeightG: cookedWeightG === undefined ? before?.cookedWeightG : cookedWeightG,
      // where it was read from; nothing here shows or changes it
      notes: before?.notes,
      ingredients: placed,
    }
    const saved = before ? await updateRecipe(tx, userId, before.id, body) : await createRecipe(tx, userId, body)
    const recipe = await read(tx, userId, saved.id)
    const digest = shown(before, recipe)
    if (!dryRun && agreed !== digest) throw new HttpError(409, 'changed', 'This recipe, or a food in it, has changed since')
    return { lines, recipe, before, digest: open.length ? null : digest }
  })
}
