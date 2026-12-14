// "Make a recipe" from a meal (#53): the foods of a meal become a recipe's ingredients, and the
// recipe can take their place in the diary, one portion where the first of them was. All in one
// transaction: the recipe is not saved when the meal changed in the meantime.
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { addEntry } from '../diary/service'
import { insertRecipe, recipeSchema } from './service'

export const replaceSchema = z.object({
  date: z.iso.date(),
  mealSlot: z.string().min(1).max(32),
  entryIds: z.array(z.uuid()).min(1).max(60)
})

export async function recipeReplacingEntries(
  db: Db,
  user: User,
  input: z.infer<typeof recipeSchema>,
  replace: z.infer<typeof replaceSchema>
) {
  return db.transaction(async txRaw => {
    const tx = txRaw as unknown as Db
    const ids = [...new Set(replace.entryIds)]
    const old = await tx
      .select({ id: diaryEntries.id, position: diaryEntries.position })
      .from(diaryEntries)
      .where(
        and(
          eq(diaryEntries.userId, user.id),
          eq(diaryEntries.date, replace.date),
          eq(diaryEntries.mealSlot, replace.mealSlot),
          inArray(diaryEntries.id, ids)
        )
      )
    if (old.length !== ids.length) throw new HttpError(409, 'meal_changed', 'That meal changed in the meantime')
    const recipe = await insertRecipe(tx, user.id, input)
    await tx.delete(diaryEntries).where(inArray(diaryEntries.id, ids))
    const entry = await addEntry(tx, user, {
      date: replace.date,
      mealSlot: replace.mealSlot,
      recipeId: recipe.id,
      amount: 1,
      unit: 'serving',
      sourceKind: 'recipe',
      estimated: false
    })
    const position = Math.min(...old.map(o => o.position))
    await tx.update(diaryEntries).set({ position }).where(eq(diaryEntries.id, entry.id))
    return { recipe, entryId: entry.id }
  })
}
