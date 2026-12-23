// The pantry: what a person has at home. Being in it says nothing about being eaten, and there is no
// amount: a product is there once or not at all, so putting it away twice (a second scan, a write an
// outbox sends again) changes nothing. Used up, it is kept out of the way with what is known of it, until it
// is bought again or forgotten.
import { and, desc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { foodBarcodes, foods, pantryItems } from '@/db/schema'
import { HttpError } from '@/server/http'
import { allBarcodeKeys, normalizeBarcode } from '@forklift/contract/food/barcode'
import type { putPantryInput, takePantryInput } from '@forklift/contract/food/schemas'
import { lastPortions } from '../diary/service'
import { foodDto, getFood, localBarcode, lookupBarcode } from './service'

type Item = typeof pantryItems.$inferSelect

/** What is at home, newest first, then what is used up, the last one first. An item without a food is a barcode nobody knows yet. */
export async function listPantry(db: Db, userId: string) {
  const read = () =>
    db
      .select({ item: pantryItems, food: foods })
      .from(pantryItems)
      .leftJoin(foods, eq(foods.id, pantryItems.foodId))
      .where(eq(pantryItems.userId, userId))
      .orderBy(desc(pantryItems.usedUpAt), desc(pantryItems.createdAt), pantryItems.id) // null, at home, comes first
  let rows = await read()
  let found = false
  for (const { item, food } of rows) {
    if (food || !item.barcode) continue
    if (await settle(db, userId, item, item.barcode)) found = true
  }
  if (found) rows = await read()
  const last = await lastPortions(db, userId, rows.flatMap((r) => (r.food ? [r.food.id] : [])))
  return rows
    .filter((r) => r.food !== null || r.item.barcode !== null)
    .map(({ item, food }) => ({
      id: item.id,
      barcode: item.barcode,
      addedAt: item.createdAt,
      usedUpAt: item.usedUpAt,
      food: food && { ...foodDto(food), last: last.get(food.id) ?? null },
    }))
}

/** An item whose food was not known: it is now, when one with its barcode was added or looked up since. */
async function settle(db: Db, userId: string, item: Item, barcode: string): Promise<boolean> {
  const n = normalizeBarcode(barcode)
  const food = n && (await localBarcode(db, userId, allBarcodeKeys(n)))
  if (!food) return false
  await db.transaction(async (tx) => {
    const [was] = await tx.delete(pantryItems).where(eq(pantryItems.id, item.id)).returning()
    if (!was) return // settled in the same moment by another request
    const made = await tx.insert(pantryItems).values({ ...was, foodId: food.id }).onConflictDoNothing().returning({ id: pantryItems.id })
    // the food is there on its own already: one of them at home is at home
    if (!made.length && !was.usedUpAt) await tx.update(pantryItems).set({ usedUpAt: null }).where(and(eq(pantryItems.userId, userId), eq(pantryItems.foodId, food.id)))
  })
  return true
}

/** Puts a food, or whatever has a barcode, in the pantry. `was`: how it was there before. */
export async function putInPantry(db: Db, userId: string, input: z.infer<typeof putPantryInput>) {
  if (input.foodId) {
    const food = await getFood(db, userId, input.foodId) // 404 unless this person can see the food
    return { was: await add(db, userId, food.id, food.barcode), barcode: food.barcode, food: foodDto(food) }
  }
  const r = await lookupBarcode(db, userId, input.barcode ?? '', input.format)
  if (r.status === 'invalid') throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
  // not looked up: the phone keeps it and sends it again, so it does not stay a barcode nobody knows
  if (r.status === 'not_found' && r.busy) throw new HttpError(429, 'provider_rate_limited', 'Too many lookups in the last minute, try again in a minute')
  if (r.status === 'not_found') return { was: await add(db, userId, null, r.barcode), barcode: r.barcode, food: null }
  const barcode = normalizeBarcode(input.barcode ?? '', input.format)?.canonical ?? null
  // put away before anybody knew it: that one gets its food
  const [unknown] = barcode
    ? await db.select().from(pantryItems).where(and(eq(pantryItems.userId, userId), isNull(pantryItems.foodId), eq(pantryItems.barcode, barcode)))
    : []
  if (unknown && barcode) await settle(db, userId, unknown, barcode)
  return { was: await add(db, userId, r.food.id, barcode), barcode, food: foodDto(r.food) }
}

async function add(db: Db, userId: string, foodId: string | null, barcode: string | null): Promise<'new' | 'home' | 'usedUp'> {
  const made = await db.insert(pantryItems).values({ userId, foodId, barcode }).onConflictDoNothing().returning({ id: pantryItems.id })
  if (made.length) return 'new'
  // bought again
  const back = await db
    .update(pantryItems)
    .set({ usedUpAt: null, createdAt: new Date() })
    .where(and(eq(pantryItems.userId, userId), foodId ? eq(pantryItems.foodId, foodId) : and(isNull(pantryItems.foodId), eq(pantryItems.barcode, barcode ?? '')), isNotNull(pantryItems.usedUpAt)))
    .returning({ id: pantryItems.id })
  return back.length ? 'usedUp' : 'home'
}

/** It is used up, or with `forget` off the list for good. One that is not there is as good as taken out. */
export async function takeFromPantry(db: Db, userId: string, input: z.infer<typeof takePantryInput>) {
  const mine = (what: SQL | undefined) => and(eq(pantryItems.userId, userId), what)
  const take = async (what: SQL | undefined) => {
    if (input.forget) await db.delete(pantryItems).where(mine(what))
    else await db.update(pantryItems).set({ usedUpAt: new Date() }).where(mine(and(what, isNull(pantryItems.usedUpAt))))
  }
  if (input.foodId) return take(eq(pantryItems.foodId, input.foodId))
  const n = normalizeBarcode(input.barcode ?? '', input.format)
  if (!n) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
  const keys = allBarcodeKeys(n)
  const named = db.select({ id: foodBarcodes.foodId }).from(foodBarcodes).where(inArray(foodBarcodes.barcode, keys))
  await take(or(inArray(pantryItems.barcode, keys), inArray(pantryItems.foodId, named)))
}
