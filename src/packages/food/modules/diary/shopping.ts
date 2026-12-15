import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { diaryEntries } from '@/db/schema'

/**
 * A shopping list from planned days: every food of the range added up by weight or volume.
 * Entries without a weight (a "1 portion" quick entry) are listed with how often they appear.
 */
export async function shoppingList(db: Db, userId: string, from: string, to: string) {
  const rows = (await db
    .select({
      name: diaryEntries.name,
      foodId: diaryEntries.foodId,
      unit: diaryEntries.equivalentUnit,
      quantity: sql<number | string | null>`sum(${diaryEntries.equivalentQuantity})`,
      times: sql<number>`count(*)::int`,
    })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), gte(diaryEntries.date, from), lte(diaryEntries.date, to), isNotNull(diaryEntries.name), sql`${diaryEntries.mealSlot} <> 'drinks'`))
    .groupBy(diaryEntries.name, diaryEntries.foodId, diaryEntries.equivalentUnit)
    .orderBy(diaryEntries.name)) as { name: string; foodId: string | null; unit: 'g' | 'ml' | null; quantity: number | string | null; times: number }[]
  return rows.map((r) => ({ name: r.name, foodId: r.foodId, unit: r.unit, quantity: r.quantity === null ? null : Math.round(Number(r.quantity)), times: r.times }))
}
