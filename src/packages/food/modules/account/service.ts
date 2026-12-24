import { cleanPlan } from '@/lib/mealPlan'
import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { DRI_CODES } from '@/lib/nutrients/dri'
import type { NutrientCode } from '@/lib/nutrients/registry'
import type { Db } from '@/db'
import {
  diaryEntries,
  favouriteFoods,
  foods,
  mealGaps,
  nutritionTargets,
  pantryItems,
  foodNames,
  foodNotes,
  foodPictures,
  recentSearches,
  recipeIngredients,
  recipes,
  savedMeals,
  supplementIngredients,
  supplementIntakes,
  supplements,
  userSupplements,
  users,
  type MacroTargets,
  type UserSettings,
  userServings,
  volumeWeights,
  checkIns,
} from '@/db/schema'
import { currentIngredients } from '../recipes/ingredients'
import { HttpError } from '@/server/http'
import type { User } from '@/server/user'
import { settingsSchema, updateMeInput, type targetsSchema } from '@forklift/contract/food/schemas'

export const DEFAULT_SETTINGS: UserSettings = {
  mealSlots: [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'lunch', name: 'Lunch' },
    { id: 'dinner', name: 'Dinner' },
    { id: 'snacks', name: 'Snacks' },
  ],
}

/** What the app writes (the contract's updateMeInput), with the nutrients that have a reference and a tidy plan. */
export const updateMeSchema = updateMeInput.extend({
  settings: settingsSchema
    .extend({
      nutrientRefs: z.partialRecord(z.enum(DRI_CODES as [NutrientCode, ...NutrientCode[]]), z.number().positive().max(100000)).optional(),
      mealPlan: settingsSchema.shape.mealPlan.unwrap().transform((p) => cleanPlan(p)).optional(),
    })
    .optional(),
})

export async function updateMe(db: Db, user: User, input: z.infer<typeof updateMeSchema>): Promise<User> {
  const ids = input.settings?.mealSlots?.map((s) => s.id)
  if (ids && new Set(ids).size !== ids.length) throw new HttpError(400, 'duplicate_slot', 'Meal slot ids must be unique')
  return db.transaction(async (tx) => {
    // read again under a lock: two changes at once (one tRPC batch) each keep the other's settings
    const [now] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).for('update')
    const before = now?.settings ?? user.settings
    const settings = input.settings ? { ...before, ...input.settings } : before
    // a list without a meal's protein choice (a rename, an app from before it) does not undo that choice
    if (input.settings?.mealSlots)
      settings.mealSlots = input.settings.mealSlots.map((s) => {
        const proteinMeal = s.proteinMeal ?? before.mealSlots.find((b) => b.id === s.id)?.proteinMeal
        return { id: s.id, name: s.name, ...(proteinMeal === undefined ? {} : { proteinMeal }) }
      })
    const { settings: _s, ...rest } = input
    const [u] = await tx
      .update(users)
      .set({ ...rest, settings, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning()
    return u
  })
}

export async function setTargets(db: Db, userId: string, input: z.infer<typeof targetsSchema>) {
  const [row] = await db
    .insert(nutritionTargets)
    .values({ userId, effectiveFrom: input.effectiveFrom, targets: input.targets })
    .onConflictDoUpdate({ target: [nutritionTargets.userId, nutritionTargets.effectiveFrom], set: { targets: input.targets } })
    .returning()
  return row
}

export async function targetHistory(db: Db, userId: string) {
  return db.select().from(nutritionTargets).where(eq(nutritionTargets.userId, userId)).orderBy(nutritionTargets.effectiveFrom)
}

/**
 * The targets in effect on each date: the latest row with effectiveFrom <= date. Days before
 * the very first targets use those first ones, so history logged before setting goals still
 * has something to be measured against.
 */
export function targetsOn(history: { effectiveFrom: string; targets: MacroTargets }[], date: string): MacroTargets | null {
  let cur: MacroTargets | null = history[0]?.targets ?? null
  for (const h of history) if (h.effectiveFrom <= date) cur = h.targets
  return cur
}

// ----------------------------------------------------------- export / delete --

/** Everything stored about a user, as plain JSON. */
export async function exportUserData(db: Db, user: User) {
  const uid = user.id
  const myRecipes = await db.select().from(recipes).where(eq(recipes.userId, uid))
  const ingredients = myRecipes.length
    ? await currentIngredients(db, uid, await db.select().from(recipeIngredients).where(inArray(recipeIngredients.recipeId, myRecipes.map((r) => r.id))))
    : []
  const mySupps = await db.select().from(supplements).where(eq(supplements.ownerId, uid))
  const suppIngr = mySupps.length
    ? await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, mySupps.map((s) => s.id)))
    : []
  return {
    format: 'opennutrition-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      locale: user.locale,
      unitSystem: user.unitSystem,
      energyUnit: user.energyUnit,
      settings: user.settings,
      createdAt: user.createdAt,
    },
    targets: await db.select().from(nutritionTargets).where(eq(nutritionTargets.userId, uid)),
    diary: await db.select().from(diaryEntries).where(eq(diaryEntries.userId, uid)).orderBy(diaryEntries.date),
    mealGaps: await db.select().from(mealGaps).where(eq(mealGaps.userId, uid)).orderBy(mealGaps.date),
    recipes: myRecipes.map((r) => ({ ...r, ingredients: ingredients.filter((i) => i.recipeId === r.id) })),
    savedMeals: await db.select().from(savedMeals).where(eq(savedMeals.userId, uid)),
    favouriteFoods: await db.select().from(favouriteFoods).where(eq(favouriteFoods.userId, uid)),
    foodNotes: await db.select().from(foodNotes).where(eq(foodNotes.userId, uid)),
    foodNames: await db.select().from(foodNames).where(eq(foodNames.userId, uid)),
    // the files are in the media folder, and in the app's backup with photos (media/<hash>)
    foodPictures: await db.select().from(foodPictures).where(eq(foodPictures.userId, uid)).orderBy(foodPictures.createdAt),
    pantry: await db.select().from(pantryItems).where(eq(pantryItems.userId, uid)).orderBy(pantryItems.createdAt),
    servings: await db.select().from(userServings).where(eq(userServings.userId, uid)),
    volumeWeights: await db.select().from(volumeWeights).where(eq(volumeWeights.userId, uid)),
    checkIns: await db.select().from(checkIns).where(eq(checkIns.userId, uid)).orderBy(checkIns.date),
    contributedFoods: await db.select().from(foods).where(eq(foods.createdBy, uid)),
    supplements: mySupps.map((s) => ({ ...s, ingredients: suppIngr.filter((i) => i.supplementId === s.id) })),
    supplementStack: await db.select().from(userSupplements).where(eq(userSupplements.userId, uid)),
    supplementIntakes: await db.select().from(supplementIntakes).where(eq(supplementIntakes.userId, uid)).orderBy(supplementIntakes.date),
    // weigh-ins, measurements and day notes are the gym's records, in the gym app's backup
    recentSearches: await db.select().from(recentSearches).where(eq(recentSearches.userId, uid)),
  }
}
