import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { diaryEntries } from '@/db/schema'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/**
 * A shopping list from planned days: every food of the range added up by weight or volume.
 * Entries without a weight (a "1 portion" quick entry) are listed with how often they appear.
 */
export const GET = route(async req => {
  const { db, user } = await withUser(req)
  const q = new URL(req.url).searchParams
  const day = z.iso.date()
  const from = day.parse(q.get('from'))
  const to = day.parse(q.get('to'))
  const rows = (await db
    .select({
      name: diaryEntries.name,
      foodId: diaryEntries.foodId,
      unit: diaryEntries.equivalentUnit,
      quantity: sql<number>`sum(${diaryEntries.equivalentQuantity})`,
      times: sql<number>`count(*)::int`
    })
    .from(diaryEntries)
    .where(
      and(
        eq(diaryEntries.userId, user.id),
        gte(diaryEntries.date, from),
        lte(diaryEntries.date, to),
        isNotNull(diaryEntries.name),
        sql`${diaryEntries.mealSlot} <> 'drinks'`
      )
    )
    .groupBy(diaryEntries.name, diaryEntries.foodId, diaryEntries.equivalentUnit)
    .orderBy(diaryEntries.name)) as {
    name: string
    foodId: string | null
    unit: 'g' | 'ml' | null
    quantity: number | null
    times: number
  }[]
  return json({
    from,
    to,
    items: rows.map(r => ({
      name: r.name,
      foodId: r.foodId,
      unit: r.unit,
      quantity: r.quantity === null ? null : Math.round(Number(r.quantity)),
      times: r.times
    }))
  })
})
