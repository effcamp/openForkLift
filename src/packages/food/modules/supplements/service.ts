// Supplements: catalogue (DSLD imports + users' own products), the user's stack with a
// schedule, and intake history. Intakes snapshot the label and store their nutrient
// contribution, computed only from declared or exactly calculated amounts.

import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { supplementIngredients, supplementIntakes, supplements, userSupplements, type SupplementSnapshot } from '@/db/schema'
import { allBarcodeKeys, normalizeBarcode } from '@forklift/contract/food/barcode'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/user'
import { searchKey } from '../foods/text'
import { LICENSES } from '../sources/licenses'
import type { NormalizedSupplement } from '../sources/dsld'
import { dayOf } from '@forklift/core/time'
import { addedOn, dosesOn, timesTakenAway } from './due'
import { normalizeIngredient, supplementContribution } from './normalize'
import type { intakeSchema, searchSupplementsInput, stackSchema, stackUpdateSchema, userSupplementSchema } from '@forklift/contract/food/schemas'

export type Supplement = typeof supplements.$inferSelect
export type SupplementIngredient = typeof supplementIngredients.$inferSelect

const uuidOk = (id: string) => z.uuid().safeParse(id).success

function visibleTo(userId: string): SQL {
  return or(isNull(supplements.ownerId), eq(supplements.ownerId, userId))!
}

// ------------------------------------------------------------------ catalogue --

/** Upsert catalogue supplements by (source, source_id) and replace their ingredient rows. Rerunnable. */
export async function upsertSupplements(db: Db, list: NormalizedSupplement[], ownerId: string | null = null): Promise<string[]> {
  const ids: string[] = []
  for (const s of list) {
    const values = {
      ownerId,
      source: s.source,
      sourceId: s.sourceId,
      brand: s.brand,
      name: s.name,
      category: s.category,
      form: s.form,
      servingQuantity: s.servingQuantity,
      servingUnit: s.servingUnit,
      servingWeightG: s.servingWeightG,
      servingsPerContainer: s.servingsPerContainer,
      barcode: s.barcode,
      license: s.license,
      attribution: s.attribution,
      sourceUrl: s.sourceUrl,
      searchText: searchKey(s.name, s.brand),
      updatedAt: new Date(),
    }
    const [row] = await db
      .insert(supplements)
      .values(values)
      .onConflictDoUpdate({ target: [supplements.source, supplements.sourceId], set: values })
      .returning({ id: supplements.id })
    await db.delete(supplementIngredients).where(eq(supplementIngredients.supplementId, row.id))
    if (s.ingredients.length) await db.insert(supplementIngredients).values(s.ingredients.map((i, position) => ({ ...i, supplementId: row.id, source: s.source, position })))
    ids.push(row.id)
  }
  return ids
}

export async function getSupplement(db: Db, userId: string, id: string): Promise<{ supplement: Supplement; ingredients: SupplementIngredient[] }> {
  if (!uuidOk(id)) throw notFound('supplement')
  const [s] = await db.select().from(supplements).where(and(eq(supplements.id, id), visibleTo(userId))).limit(1)
  if (!s) throw notFound('supplement')
  const ingredients = await db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, id)).orderBy(asc(supplementIngredients.position))
  return { supplement: s, ingredients }
}

export function supplementDto(s: Supplement, ingredients: SupplementIngredient[]) {
  const { searchText: _s, ...rest } = s
  return { ...rest, ingredients: ingredients.map(({ supplementId: _id, ...i }) => i) }
}

export async function searchSupplements(db: Db, userId: string, input: z.infer<typeof searchSupplementsInput>) {
  const key = searchKey(input.q)
  const where: SQL[] = [visibleTo(userId)]
  if (key) where.push(sql`(${supplements.searchText} like ${'%' + key.replace(/[\\%_]/g, (c) => '\\' + c) + '%'} or word_similarity(${key}, ${supplements.searchText}) >= 0.45)`)
  const rows = await db
    .select()
    .from(supplements)
    .where(and(...where))
    .orderBy(key ? sql`word_similarity(${key}, ${supplements.searchText}) desc` : desc(supplements.updatedAt), asc(supplements.name))
    .limit(input.pageSize + 1)
    .offset((input.page - 1) * input.pageSize)
  const page = rows.slice(0, input.pageSize)
  const ings = page.length ? await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, page.map((r) => r.id))) : []
  return {
    items: page.map((s) => supplementDto(s, ings.filter((i) => i.supplementId === s.id).sort((a, b) => a.position - b.position))),
    hasMore: rows.length > input.pageSize,
  }
}

/** A supplement by its barcode, for the scanner (planned: FEATURES.md, NIH DSLD label database). */
export async function supplementByBarcode(db: Db, userId: string, raw: string) {
  const n = normalizeBarcode(raw)
  if (!n) throw new HttpError(400, 'invalid_barcode', 'Not a valid EAN/UPC code')
  const [s] = await db.select().from(supplements).where(and(inArray(supplements.barcode, allBarcodeKeys(n)), visibleTo(userId))).limit(1)
  if (!s) return null
  return getSupplement(db, userId, s.id)
}

function fromUserInput(input: z.infer<typeof userSupplementSchema>, sourceId: string): NormalizedSupplement {
  let barcode: string | null = null
  if (input.barcode) {
    const n = normalizeBarcode(input.barcode)
    if (!n) throw new HttpError(400, 'invalid_barcode', 'Not a valid EAN/UPC code')
    barcode = n.canonical
  }
  return {
    source: 'user',
    sourceId,
    brand: input.brand ?? null,
    name: input.name,
    category: input.category,
    form: input.form,
    servingQuantity: input.servingQuantity,
    servingUnit: input.servingUnit,
    servingWeightG: input.servingWeightG ?? (input.servingUnit === 'g' ? input.servingQuantity : null),
    servingsPerContainer: input.servingsPerContainer ?? null,
    barcode,
    barcodeAliases: [],
    license: LICENSES.user.id,
    attribution: 'Entered by the user from the product label',
    sourceUrl: null,
    ingredients: input.ingredients.map((i) => normalizeIngredient(i)),
  }
}

export async function createUserSupplement(db: Db, user: User, input: z.infer<typeof userSupplementSchema>) {
  const [id] = await upsertSupplements(db, [fromUserInput(input, crypto.randomUUID())], user.id)
  return getSupplement(db, user.id, id)
}

async function ownSupplement(db: Db, userId: string, id: string) {
  const r = await getSupplement(db, userId, id)
  if (r.supplement.ownerId !== userId) throw new HttpError(403, 'forbidden', 'Catalogue supplements cannot be edited; add your own product instead')
  return r
}

/** `correctTaken`: the label was wrong, so the doses already taken are worked out again with the new one. */
export async function updateUserSupplement(db: Db, user: User, id: string, input: z.infer<typeof userSupplementSchema>, correctTaken = false) {
  const { supplement } = await ownSupplement(db, user.id, id)
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await upsertSupplements(tx, [fromUserInput(input, supplement.sourceId)], user.id)
    const now = await getSupplement(tx, user.id, id)
    if (correctTaken) {
      const snapshot = snapshotSupplement(now.supplement, now.ingredients)
      const mine = and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.supplementId, id))
      // what a dose adds goes by its servings, of which there are few different numbers
      for (const { servings } of await tx.selectDistinct({ servings: supplementIntakes.servings }).from(supplementIntakes).where(mine)) {
        const c = supplementContribution(snapshot, servings)
        await tx.update(supplementIntakes).set({ snapshot, nutrients: c.nutrients, nutrientFlags: c.flags }).where(and(mine, eq(supplementIntakes.servings, servings)))
      }
    }
    return now
  })
}

export async function deleteUserSupplement(db: Db, user: User, id: string) {
  await ownSupplement(db, user.id, id)
  // Links to a supplement are plain uuids (db/schema.ts, foodCatalogue): what the foreign keys did, done here.
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await tx.delete(userSupplements).where(eq(userSupplements.supplementId, id))
    await tx.update(supplementIntakes).set({ supplementId: null }).where(eq(supplementIntakes.supplementId, id))
    await tx.delete(supplements).where(and(eq(supplements.id, id), eq(supplements.ownerId, user.id)))
  })
}

// ---------------------------------------------------------------------- stack --

export async function addToStack(db: Db, user: User, input: z.infer<typeof stackSchema>) {
  await getSupplement(db, user.id, input.supplementId)
  const values = {
    userId: user.id,
    supplementId: input.supplementId,
    schedule: input.schedule ?? null,
    snooze: input.snooze ?? null,
    favourite: input.favourite,
    countsTowardTotals: input.countsTowardTotals,
    notes: input.notes ?? null,
    active: true,
  }
  const [row] = await db
    .insert(userSupplements)
    // on the first add only: added again while it is there, it has been due since the first day
    .values({ ...values, addedOn: input.addedOn ?? null })
    .onConflictDoUpdate({ target: [userSupplements.userId, userSupplements.supplementId], set: values })
    .returning()
  return stackRow(row)
}

/** A row as it is answered: the day it was added is always known (due.ts). */
const stackRow = (row: typeof userSupplements.$inferSelect) => ({ ...row, addedOn: addedOn(row) })

async function ownStackItem(db: Db, userId: string, id: string) {
  if (!uuidOk(id)) throw notFound('stack item')
  const [r] = await db.select().from(userSupplements).where(and(eq(userSupplements.id, id), eq(userSupplements.userId, userId))).limit(1)
  if (!r) throw notFound('stack item')
  return r
}

export async function updateStack(db: Db, user: User, id: string, input: z.infer<typeof stackUpdateSchema>) {
  const cur = await ownStackItem(db, user.id, id)
  const gone = timesTakenAway(cur.schedule?.times ?? [], input.schedule?.times ?? cur.schedule?.times ?? [])
  // a dose taken at a time that is gone was that dose, not the next one of its day (due.ts takenAt)
  if (gone.length)
    await db
      .update(supplementIntakes)
      .set({ scheduledTime: null })
      .where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.supplementId, cur.supplementId), inArray(supplementIntakes.scheduledTime, gone), gte(supplementIntakes.date, dayOf(Date.now(), 'Etc/GMT+12'))))
  const [row] = await db
    .update(userSupplements)
    .set({
      schedule: input.schedule === undefined ? cur.schedule : input.schedule,
      snooze: input.snooze === undefined ? cur.snooze : input.snooze,
      favourite: input.favourite ?? cur.favourite,
      countsTowardTotals: input.countsTowardTotals ?? cur.countsTowardTotals,
      notes: input.notes === undefined ? cur.notes : input.notes,
      active: input.active ?? cur.active,
    })
    .where(eq(userSupplements.id, id))
    .returning()
  return stackRow(row)
}

export async function removeFromStack(db: Db, user: User, id: string) {
  await ownStackItem(db, user.id, id)
  await db.delete(userSupplements).where(and(eq(userSupplements.id, id), eq(userSupplements.userId, user.id)))
}

/** The stack with products, and for `date` which scheduled doses are due and which are taken. */
export async function listStack(db: Db, user: User, date: string) {
  const rows = await db
    .select({ item: userSupplements, supplement: supplements })
    .from(userSupplements)
    .innerJoin(supplements, eq(supplements.id, userSupplements.supplementId))
    .where(eq(userSupplements.userId, user.id))
    .orderBy(desc(userSupplements.favourite), asc(supplements.name))
  const ids = rows.map((r) => r.supplement.id)
  const ings = ids.length ? await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, ids)) : []
  const intakes = await db.select().from(supplementIntakes).where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.date, date)))
  return rows.map(({ item, supplement }) => {
    const mine = intakes.filter((i) => i.supplementId === supplement.id)
    return {
      ...stackRow(item),
      supplement: supplementDto(supplement, ings.filter((i) => i.supplementId === supplement.id).sort((a, b) => a.position - b.position)),
      today: { doses: dosesOn(item, date, mine), intakeCount: mine.length },
    }
  })
}

// -------------------------------------------------------------------- intakes --

export function snapshotSupplement(s: Supplement, ings: SupplementIngredient[]): SupplementSnapshot {
  return {
    supplementId: s.id,
    brand: s.brand,
    name: s.name,
    category: s.category,
    servingQuantity: s.servingQuantity,
    servingUnit: s.servingUnit,
    servingWeightG: s.servingWeightG,
    barcode: s.barcode,
    source: s.source,
    license: s.license,
    ingredients: ings.map((i) => ({
      name: i.name,
      amount: i.amount,
      unit: i.unit,
      form: i.form,
      amountBasis: i.amountBasis,
      nutrientCode: i.nutrientCode,
      elementalAmount: i.elementalAmount,
      elementalSource: i.elementalSource,
    })),
  }
}

export async function logIntake(db: Db, user: User, input: z.infer<typeof intakeSchema>) {
  const { supplement, ingredients } = await getSupplement(db, user.id, input.supplementId)
  const [stack] = await db
    .select()
    .from(userSupplements)
    .where(and(eq(userSupplements.userId, user.id), eq(userSupplements.supplementId, supplement.id)))
    .limit(1)
  const counts = input.countsTowardTotals ?? stack?.countsTowardTotals ?? true
  if (input.scheduledTime) {
    const dup = await db
      .select({ id: supplementIntakes.id })
      .from(supplementIntakes)
      .where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.supplementId, supplement.id), eq(supplementIntakes.date, input.date), eq(supplementIntakes.scheduledTime, input.scheduledTime)))
      .limit(1)
    if (dup[0]) throw new HttpError(409, 'already_taken', 'This scheduled dose is already logged')
  }
  const snapshot = snapshotSupplement(supplement, ingredients)
  const contribution = supplementContribution(snapshot, input.servings)
  const [row] = await db
    .insert(supplementIntakes)
    .values({
      userId: user.id,
      supplementId: supplement.id,
      date: input.date,
      takenAt: input.takenAt ? new Date(input.takenAt) : new Date(),
      scheduledTime: input.scheduledTime ?? null,
      servings: input.servings,
      countsTowardTotals: counts,
      nutrients: contribution.nutrients,
      nutrientFlags: contribution.flags,
      snapshot,
      notes: input.notes ?? null,
    })
    .returning()
  return row
}

export async function deleteIntake(db: Db, user: User, id: string) {
  if (!uuidOk(id)) throw notFound('intake')
  const r = await db.delete(supplementIntakes).where(and(eq(supplementIntakes.id, id), eq(supplementIntakes.userId, user.id))).returning({ id: supplementIntakes.id })
  if (!r.length) throw notFound('intake')
}

export async function listIntakes(db: Db, user: User, from: string, to: string) {
  const rows = await db
    .select()
    .from(supplementIntakes)
    .where(and(eq(supplementIntakes.userId, user.id), gte(supplementIntakes.date, from), lte(supplementIntakes.date, to)))
    .orderBy(desc(supplementIntakes.takenAt))
  return rows.map(({ userId: _u, ...r }) => r)
}
