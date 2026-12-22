// Food diary: entries, meal subtotals, day totals, copying, favourites and saved meals.
//
// Every entry stores the snapshot it was logged from and its computed nutrients. Editing the
// amount recomputes from that snapshot, so a catalogue update (or a re-import) never changes
// what a past day shows.

import { createHash } from 'node:crypto'
import { and, asc, count, desc, eq, gte, inArray, lte, max, min, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { listMyServings, withMyServings } from '@/modules/foods/servings'
import { VOLUME_UNITS } from '@/lib/nutrients/units'
import type { Db } from '@/db'
import { body } from '@/modules/body/source'
import { diaryEntries, favouriteFoods, foods, savedMeals, supplementIntakes, users, type EntrySourceKind, type FoodSnapshot, type SavedMealItem } from '@/db/schema'
import { nutrientsFor, sumNutrients } from '@/lib/nutrients/calc'
import { cleanNutrients, type NutrientMap } from '@/lib/nutrients/registry'
import { HttpError, notFound, refusal } from '@/server/http'
import type { User } from '@/server/user'
import { foodDto, getFood } from '../foods/service'
import { standsFor } from '../foods/version'
import { getOwnRecipe, snapshotFromMade, snapshotFromRecipe } from '../recipes/service'
import { basisFromSnapshot, snapshotFromFood } from './snapshot'
import type { addEntrySchema, copySchema, logMealInput, savedMealSchema, updateEntrySchema, updateSavedMealSchema } from '@forklift/contract/food/schemas'
import { addDays } from '@forklift/core/time'

export type DiaryEntry = typeof diaryEntries.$inferSelect

export type AddEntryInput = z.infer<typeof addEntrySchema>

/** Drinks live in their own slot: always there, never one of the meals. */
export const DRINKS_SLOT = 'drinks'

/** How much of an entry is liquid, in ml: from a volume unit, or from the ml a serving stands for. */
export function volumeMl(e: { amount: number; unit: string; equivalentQuantity: number | null; equivalentUnit: string | null }): number {
  const f = (VOLUME_UNITS as Record<string, number>)[e.unit]
  if (f) return e.amount * f
  if (e.equivalentUnit === 'ml' && e.equivalentQuantity) return e.equivalentQuantity
  return 0
}

/** What counts toward the water goal: every drink except alcoholic ones (beer, wine, spirits). */
export function hydrationMl(e: Parameters<typeof volumeMl>[0] & { nutrients: NutrientMap }): number {
  return (e.nutrients.alcohol ?? 0) > 0 ? 0 : volumeMl(e)
}

/** Thicker than this (kcal per ml) is not a drink: oil, cream, syrup, a sauce measured in spoons. */
const DRINK_MAX_KCAL_PER_ML = 1.5

const DRINK_WORDS = /\b(drinks?|beverages?|getranke?|boissons?|bevande|bebidas?|juice|saft|schorle|jus|succo|zumo|sumo|nectar|tea|tee|eistee|iced? tea|infusion|coffee|kaffee|cafe|caffe|espresso|cappuccino|latte( macchiato)?|cola|coke|soda|limonade|lemonade|limo|gazosa|water|wasser|eau|acqua|agua|milk|milch|lait|leche|leite|smoothie|shake|kombucha|energy|monster|red bull|rivella|sprite|fanta|pepsi|isotonic|sports drink)\b/
const VOLUME_LABEL = /\d\s*(ml|cl|dl|l|fl\.?\s*oz)\b/i

/**
 * Is this food a drink although the catalogue measures it in grams? Many scanned products and all
 * of the USDA's drinks are per 100 g. Told by its name ("Ice Tea Peach", "Energy drink") or by a
 * portion that is stated as a volume ("500 ml", "8 fl oz").
 */
export function looksLikeDrink(name: string, servingLabels: string): boolean {
  const n = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return DRINK_WORDS.test(n) || VOLUME_LABEL.test(servingLabels)
}

type WaterEntry = Parameters<typeof hydrationMl>[0] & { mealSlot: string; name?: string | null; servingLabels?: string | null; snapshot?: { servings?: { label: string }[] } | null }

/**
 * What an entry adds to the water goal, wherever it was logged. In the Drinks section everything
 * without alcohol counts. In a meal, anything logged as a liquid counts the same way (the can of
 * energy drink scanned with lunch, the glass of milk at breakfast), and so does a drink the
 * catalogue only knows by weight (a gram of it taken as a millilitre). What is no drink at all
 * (oil, cream, syrup, milk chocolate) is left out by how much energy it packs.
 */
export function waterMl(e: WaterEntry): number {
  if ((e.nutrients.alcohol ?? 0) > 0) return 0
  let ml = volumeMl(e)
  if (ml <= 0) {
    const grams = e.equivalentUnit === 'g' && e.equivalentQuantity ? e.equivalentQuantity : e.unit === 'g' ? e.amount : e.unit === 'kg' ? e.amount * 1000 : 0
    const labels = e.servingLabels ?? (e.snapshot?.servings ?? []).map((s) => s.label).join(' ')
    if (grams > 0 && looksLikeDrink(e.name ?? '', labels)) ml = grams
  }
  if (ml <= 0) return 0
  if (e.mealSlot === DRINKS_SLOT) return ml
  return (e.nutrients.energy ?? 0) / ml > DRINK_MAX_KCAL_PER_ML ? 0 : ml
}

function assertSlot(user: User, slot: string) {
  if (slot === DRINKS_SLOT) return
  if (!user.settings.mealSlots.some((s) => s.id === slot)) throw new HttpError(400, 'unknown_meal', `Unknown meal "${slot}"`)
}

type QuickEntry = NonNullable<AddEntryInput['custom']>

/** A quick entry's snapshot; with a weight, the portion can be logged again by the gram. */
function quickSnapshot({ name, nutrients, weightG }: QuickEntry): FoodSnapshot {
  return {
    foodId: null, recipeId: null, source: 'custom', sourceId: null, name, brand: null,
    basisUnit: 'serving', nutrients: cleanNutrients(nutrients), flags: {}, density: null,
    servings: [weightG ? { id: 'entry', label: 'portion', quantity: weightG, unit: 'g' } : { id: 'entry', label: 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry',
    packageQuantity: null, license: null, attribution: null, capturedFrom: null,
  }
}

/** A quick entry that says what it weighs is kept by weight ("256 g"), not as "1 serving". */
const quickPortion = (amount: number, unit: string, q: QuickEntry | null | undefined) =>
  q?.weightG && unit === 'serving' ? { amount: amount * q.weightG, unit: 'g' } : { amount, unit }

async function resolveSnapshot(db: Db, user: User, input: AddEntryInput): Promise<FoodSnapshot> {
  if (input.foodId) {
    const food = await getFood(db, user.id, input.foodId)
    const snap = withMyServings(snapshotFromFood(food), await listMyServings(db, user.id, input.foodId))
    // the diary shows the food's English name when the source has one
    return food.names.en ? { ...snap, name: food.names.en } : snap
  }
  if (input.recipeId) {
    const r = await getOwnRecipe(db, user.id, input.recipeId)
    return snapshotFromRecipe(r.recipe, r.ingredients)
  }
  if (input.custom) return quickSnapshot(input.custom)
  if (input.snapshot) {
    const s = input.snapshot
    return {
      foodId: null, recipeId: null, source: s.source, sourceId: s.sourceId ?? null, name: s.name, brand: s.brand ?? null,
      basisUnit: s.basisUnit, nutrients: cleanNutrients(s.nutrients), flags: {}, density: null, servings: s.servings,
      defaultServingId: s.defaultServingId ?? null, packageQuantity: null, license: s.license ?? null, attribution: s.attribution ?? null, capturedFrom: null,
    }
  }
  throw new HttpError(400, 'nothing_to_log', 'Provide foodId, recipeId, custom or snapshot')
}

export function computeEntry(snapshot: FoodSnapshot, amount: number, unitStr: string) {
  const r = nutrientsFor(basisFromSnapshot(snapshot), { amount, unit: unitStr })
  return { nutrients: r.nutrients, nutrientFlags: r.flags, equivalentQuantity: r.equivalent?.quantity ?? null, equivalentUnit: r.equivalent?.unit ?? null }
}

export async function nextPosition(db: Db, userId: string, date: string, slot: string) {
  const [r] = await db
    .select({ m: max(diaryEntries.position) })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, date), eq(diaryEntries.mealSlot, slot)))
  return (r?.m ?? -1) + 1
}

export async function addEntry(db: Db, user: User, input: AddEntryInput): Promise<DiaryEntry> {
  assertSlot(user, input.mealSlot)
  const snapshot = await resolveSnapshot(db, user, input)
  const { amount, unit } = quickPortion(input.amount, input.unit, input.custom)
  const computed = computeEntry(snapshot, amount, unit)
  const [row] = await db
    .insert(diaryEntries)
    .values({
      userId: user.id,
      date: input.date,
      mealSlot: input.mealSlot,
      position: await nextPosition(db, user.id, input.date, input.mealSlot),
      // logged before the phone knew of a corrected version: the numbers it was logged with, for the food it is now
      foodId: snapshot.foodId && (await standsFor(db, user.id, snapshot.foodId)),
      recipeId: snapshot.recipeId ?? null,
      sourceKind: input.sourceKind as EntrySourceKind,
      name: snapshot.name,
      brand: snapshot.brand,
      amount,
      unit,
      ...computed,
      snapshot,
      estimated: input.estimated || input.sourceKind === 'ai_photo',
      note: input.note ?? null,
    })
    .returning()
  return row
}

async function ownEntry(db: Db, userId: string, id: string): Promise<DiaryEntry> {
  if (!z.uuid().safeParse(id).success) throw notFound('entry')
  const [e] = await db.select().from(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId))).limit(1)
  if (!e) throw notFound('entry')
  return e
}

// Only a quick entry has a name and numbers to change, and only a recipe its ingredients.
function checkEditable(e: DiaryEntry, input: z.infer<typeof updateEntrySchema>) {
  if (input.custom && (e.foodId || e.recipeId || e.snapshot.source !== 'custom')) throw new HttpError(400, 'not_a_quick_entry', 'Only a quick entry has a name and numbers to change')
  if (input.recipe && e.snapshot.source !== 'recipe') throw new HttpError(400, 'not_a_recipe', 'Only a recipe has ingredients to change')
}

async function updatedSnapshot(db: Db, user: User, e: DiaryEntry, input: z.infer<typeof updateEntrySchema>): Promise<DiaryEntry['snapshot']> {
  if (input.custom) return quickSnapshot(input.custom)
  if (input.recipe) return snapshotFromMade(db, user.id, { name: e.name, recipeId: e.recipeId, made: e.snapshot.made }, input.recipe)
  return e.snapshot
}

/**
 * Changes an entry. `agoMs` is the age of a change that waited on a device: the last change made is the
 * one that counts, so an entry changed since then stays as it is.
 */
export async function updateEntry(db: Db, user: User, id: string, input: z.infer<typeof updateEntrySchema>, agoMs?: number): Promise<DiaryEntry> {
  const e = await ownEntry(db, user.id, id)
  const madeAt = new Date(Date.now() - (agoMs ?? 0))
  if (agoMs !== undefined && e.updatedAt > madeAt) return e
  if (input.mealSlot) assertSlot(user, input.mealSlot)
  const quick = input.custom
  const made = input.recipe
  checkEditable(e, input)
  const snapshot = await updatedSnapshot(db, user, e, input)
  // new numbers are for the whole portion, so the amount starts over as one of it
  const { amount, unit: u } = quick
    ? quickPortion(input.amount ?? 1, input.unit ?? 'serving', quick)
    : { amount: input.amount ?? e.amount, unit: input.unit ?? e.unit }
  const computed = quick || made || input.amount !== undefined || input.unit !== undefined ? computeEntry(snapshot, amount, u) : {}
  const [row] = await db
    .update(diaryEntries)
    .set({
      amount,
      unit: u,
      ...computed,
      name: quick ? snapshot.name : e.name,
      snapshot,
      mealSlot: input.mealSlot ?? e.mealSlot,
      date: input.date ?? e.date,
      note: input.note === undefined ? e.note : input.note,
      estimated: input.estimated ?? e.estimated,
      updatedAt: madeAt,
    })
    .where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, user.id)))
    .returning()
  return row
}

/** Answers the entry it deleted, so whoever asked can say what is gone. */
export async function deleteEntry(db: Db, userId: string, id: string): Promise<DiaryEntry> {
  const e = await ownEntry(db, userId, id)
  await db.delete(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId)))
  return e
}

function cloneValues(e: DiaryEntry, date: string, slot: string, position: number, kind: EntrySourceKind) {
  const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = e
  return { ...rest, date, mealSlot: slot, position, sourceKind: kind }
}

export async function duplicateEntry(db: Db, user: User, id: string, target: { date?: string; mealSlot?: string }) {
  const e = await ownEntry(db, user.id, id)
  const date = target.date ?? e.date
  const slot = target.mealSlot ?? e.mealSlot
  assertSlot(user, slot)
  const [row] = await db.insert(diaryEntries).values(cloneValues(e, date, slot, await nextPosition(db, user.id, date, slot), 'copy')).returning()
  return row
}

/** Copy a meal or repeat a whole day. Copies keep the original snapshots. */
export async function copyEntries(db: Db, user: User, input: z.infer<typeof copySchema>): Promise<DiaryEntry[]> {
  const where = [eq(diaryEntries.userId, user.id), eq(diaryEntries.date, input.fromDate)]
  if (input.fromMeal) where.push(eq(diaryEntries.mealSlot, input.fromMeal))
  const src = await db.select().from(diaryEntries).where(and(...where)).orderBy(asc(diaryEntries.mealSlot), asc(diaryEntries.position))
  if (input.toMeal) assertSlot(user, input.toMeal)
  const out: DiaryEntry[] = []
  for (const e of src) {
    const slot = input.toMeal ?? e.mealSlot
    if (slot !== DRINKS_SLOT && !user.settings.mealSlots.some((s) => s.id === slot)) continue
    const [row] = await db.insert(diaryEntries).values(cloneValues(e, input.toDate, slot, await nextPosition(db, user.id, input.toDate, slot), 'copy')).returning()
    out.push(row)
  }
  return out
}

export function entryDto(e: DiaryEntry) {
  const { userId: _u, ...rest } = e
  return rest
}

/** One day: entries per meal with subtotals, food totals, supplement contributions and the combined total. */
/** Which meals have something in them, day by day: the diary's calendar shows what was missed. */
export async function loggedMeals(db: Db, userId: string, from: string, to: string) {
  const mine = and(eq(diaryEntries.userId, userId), ne(diaryEntries.mealSlot, DRINKS_SLOT))
  const rows = await db
    .selectDistinct({ date: diaryEntries.date, meal: diaryEntries.mealSlot })
    .from(diaryEntries)
    .where(and(mine, gte(diaryEntries.date, from), lte(diaryEntries.date, to)))
    .orderBy(asc(diaryEntries.date), asc(diaryEntries.mealSlot))
  const [f] = await db.select({ first: min(diaryEntries.date) }).from(diaryEntries).where(mine)
  const days: Record<string, string[]> = {}
  for (const { date, meal } of rows) (days[date] ??= []).push(meal)
  return { first: f?.first ?? null, days }
}

export async function getDay(db: Db, user: User, date: string) {
  const entries = await db
    .select()
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, user.id), eq(diaryEntries.date, date)))
    .orderBy(asc(diaryEntries.position), asc(diaryEntries.createdAt))
  const intakes = await db.select().from(supplementIntakes).where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.date, date))).orderBy(asc(supplementIntakes.takenAt))
  const noteText = await body().note(db, user.id, date)

  const slots = [...user.settings.mealSlots]
  // entries in a slot that was since removed from settings still show up
  for (const e of entries) if (e.mealSlot !== DRINKS_SLOT && !slots.some((s) => s.id === e.mealSlot)) slots.push({ id: e.mealSlot, name: e.mealSlot })
  const drinkList = entries.filter((e) => e.mealSlot === DRINKS_SLOT)
  const meals = slots.map((s) => {
    const list = entries.filter((e) => e.mealSlot === s.id)
    return { id: s.id, name: s.name, ...(s.proteinMeal === undefined ? {} : { proteinMeal: s.proteinMeal }), entries: list.map(entryDto), subtotal: sumNutrients(list.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags }))) }
  })
  const counted = intakes.filter((i) => i.countsTowardTotals)
  const food = sumNutrients(entries.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags })))
  const supplements = sumNutrients(counted.map((i) => ({ nutrients: i.nutrients, flags: i.nutrientFlags })))
  // The combined total adds supplement nutrients on top of food; it does not mark food totals
  // as partial just because a supplement lacks, say, carbohydrate.
  const combined = { ...food, totals: { ...food.totals } }
  for (const [code, v] of Object.entries(supplements.totals)) {
    const k = code as keyof typeof combined.totals
    combined.totals[k] = (combined.totals[k] ?? 0) + (v as number)
  }

  // the same product logged as food and as a supplement on one day is probably double-counted
  const foodBarcodes = new Set<string>()
  const ids = entries.map((e) => e.foodId).filter(Boolean) as string[]
  if (ids.length) for (const r of await db.select({ b: foods.barcode }).from(foods).where(inArray(foods.id, ids))) if (r.b) foodBarcodes.add(r.b)
  const possibleDoubleCount = intakes.filter((i) => i.countsTowardTotals && i.snapshot.barcode && foodBarcodes.has(i.snapshot.barcode)).map((i) => i.id)

  return {
    date,
    meals,
    drinks: {
      entries: drinkList.map((e) => ({ ...entryDto(e), ml: Math.round(volumeMl(e)) })),
      // toward the water goal: everything here, and what was drunk with a meal (`mealMl` of it)
      ml: Math.round(entries.reduce((a, e) => a + waterMl(e), 0)),
      mealMl: Math.round(entries.filter((e) => e.mealSlot !== DRINKS_SLOT).reduce((a, e) => a + waterMl(e), 0)),
      subtotal: sumNutrients(drinkList.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags }))),
    },
    supplementIntakes: intakes.map(({ userId: _u, ...i }) => i),
    totals: { food, supplements, combined },
    possibleDoubleCount,
    note: noteText,
  }
}

// --------------------------------------------------- recents and favourites --

/** How far back "Most often" and the usual meals count. */
export const FREQUENT_DAYS = 90

/** How often each of these foods was logged lately, meal by meal: the app puts a meal's usual ones first (#456). */
async function mealsOf(db: Db, userId: string, ids: string[]) {
  const rows = await db
    .select({ id: diaryEntries.foodId, meal: diaryEntries.mealSlot, times: count() })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.foodId, ids), gte(diaryEntries.createdAt, sql`now() - make_interval(days => ${FREQUENT_DAYS})`)))
    .groupBy(diaryEntries.foodId, diaryEntries.mealSlot)
  const by = new Map<string, Record<string, number>>()
  for (const { id, meal, times } of rows) if (id) by.set(id, { ...by.get(id), [meal]: times })
  return by
}

/**
 * Foods used lately, newest first: logged in the diary, or put in a recipe (#458). `last` is the portion
 * logged last, to repeat it in one tap; a food only ever put in a recipe was not eaten by itself and has
 * none. Each of the two has a limit of its own, so a long recipe takes no logged food's place.
 */
export async function recentFoods(db: Db, userId: string, limit = 20) {
  const res = (await db.execute(sql`
    with uses as (
      select food_id, created_at as at, null::int as position
      from diary_entries where user_id = ${userId} and food_id is not null
      union all
      select i.food_id, i.created_at, i.position
      from recipe_ingredients i join recipes r on r.id = i.recipe_id
      where r.user_id = ${userId} and i.food_id is not null
    ), used as (
      select food_id, max(at) as at,
        max(at) filter (where position is null) as logged,
        max(at) filter (where position is not null) as cooked,
        -- its place in that recipe: what was saved at once stays in the recipe's order
        (array_agg(position order by at desc, position) filter (where position is not null))[1] as position
      from uses group by food_id
    ), ranked as (
      select *, row_number() over (order by logged desc nulls last) as nth_logged,
        row_number() over (order by cooked desc nulls last, position) as nth_cooked
      from used
    )
    select u.food_id, l.amount, l.unit, l.meal_slot
    from ranked u left join lateral (
      select amount, unit, meal_slot from diary_entries
      where user_id = ${userId} and food_id = u.food_id
      order by created_at desc limit 1
    ) l on true
    where (u.logged is not null and u.nth_logged <= ${limit}) or (u.cooked is not null and u.nth_cooked <= ${limit})
    order by u.at desc, u.position`)) as unknown as { rows?: RecentRow[] } | RecentRow[]
  const recent = Array.isArray(res) ? res : (res.rows ?? [])
  const ids = recent.map((r) => r.food_id)
  if (!ids.length) return []
  const rows = await db.select().from(foods).where(inArray(foods.id, ids))
  const byId = new Map(rows.map((f) => [f.id, f]))
  const meals = await mealsOf(db, userId, ids)
  return recent.flatMap((r) => {
    const f = byId.get(r.food_id)
    if (!f) return []
    const last = r.unit === null ? null : { amount: Number(r.amount), unit: r.unit, mealSlot: r.meal_slot }
    return [{ ...foodDto(f), last, meals: meals.get(f.id) ?? {} }]
  })
}

/** The portion each of these foods was logged at last, as `recentFoods` says it: for those a search found. */
export async function lastPortions(db: Db, userId: string, ids: string[]): Promise<Map<string, { amount: number; unit: string; mealSlot: string }>> {
  if (!ids.length) return new Map()
  const rows = await db
    .selectDistinctOn([diaryEntries.foodId], { foodId: diaryEntries.foodId, amount: diaryEntries.amount, unit: diaryEntries.unit, mealSlot: diaryEntries.mealSlot })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.foodId, ids)))
    .orderBy(diaryEntries.foodId, desc(diaryEntries.createdAt))
  return new Map(rows.flatMap(({ foodId, ...last }) => (foodId ? [[foodId, last] as const] : [])))
}

/**
 * The foods logged most often in the last 90 days up to `today` (days planned ahead do not count
 * yet), at least twice, with how many times and the amount used last. With a meal, that meal only
 * (#61, idea by @Borgna02).
 */
export async function frequentFoods(db: Db, userId: string, opts: { today: string; meal?: string; limit?: number }) {
  const from = addDays(opts.today, -FREQUENT_DAYS)
  const inMeal = opts.meal ? sql`and meal_slot = ${opts.meal}` : sql``
  const res = (await db.execute(sql`
    with counted as (
      select food_id, count(*)::int as times, max(created_at) as latest
      from diary_entries
      where user_id = ${userId} and food_id is not null and date >= ${from} and date <= ${opts.today} ${inMeal}
      group by food_id having count(*) >= 2
      order by times desc, latest desc limit ${opts.limit ?? 20}
    ), last as (
      select distinct on (food_id) food_id, amount, unit, meal_slot
      from diary_entries
      where user_id = ${userId} and food_id in (select food_id from counted) and date <= ${opts.today} ${inMeal}
      order by food_id, created_at desc
    )
    select c.food_id, c.times, l.amount, l.unit, l.meal_slot
    from counted c join last l using (food_id)
    order by c.times desc, c.latest desc`)) as unknown as { rows?: FrequentRow[] } | FrequentRow[]
  const top = Array.isArray(res) ? res : (res.rows ?? [])
  if (!top.length) return []
  const ids = top.map((r) => r.food_id)
  const rows = await db.select().from(foods).where(inArray(foods.id, ids))
  const byId = new Map(rows.map((f) => [f.id, f]))
  const meals = await mealsOf(db, userId, ids)
  return top.flatMap((r) => {
    const f = byId.get(r.food_id)
    return f ? [{ ...foodDto(f), times: Number(r.times), last: { amount: Number(r.amount), unit: r.unit, mealSlot: r.meal_slot }, meals: meals.get(f.id) ?? {} }] : []
  })
}
interface FrequentRow extends LastRow {
  times: number | string
}
type RecentRow = { food_id: string } & (Omit<LastRow, 'food_id'> | { amount: null; unit: null; meal_slot: null })
interface LastRow {
  food_id: string
  amount: number | string
  unit: string
  meal_slot: string
}

export async function setFavourite(db: Db, userId: string, foodId: string, on: boolean) {
  await getFood(db, userId, foodId)
  if (on) await db.insert(favouriteFoods).values({ userId, foodId }).onConflictDoNothing()
  else await db.delete(favouriteFoods).where(and(eq(favouriteFoods.userId, userId), eq(favouriteFoods.foodId, foodId)))
}

export async function listFavourites(db: Db, userId: string) {
  const rows = await db
    .select({ food: foods })
    .from(favouriteFoods)
    .innerJoin(foods, eq(foods.id, favouriteFoods.foodId))
    .where(eq(favouriteFoods.userId, userId))
    .orderBy(desc(favouriteFoods.createdAt))
  return rows.map((r) => foodDto(r.food))
}

// ---------------------------------------------------------------- saved meals --

export async function createSavedMeal(db: Db, userId: string, input: z.infer<typeof savedMealSchema>) {
  const entries = await db.select().from(diaryEntries).where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.id, input.entryIds)))
  if (entries.length !== new Set(input.entryIds).size) throw notFound('entry')
  const items: SavedMealItem[] = entries.map((e) => ({ foodId: e.foodId, recipeId: e.recipeId, name: e.name, amount: e.amount, unit: e.unit, snapshot: e.snapshot }))
  const [row] = await db.insert(savedMeals).values({ userId, name: input.name, items }).returning()
  // the entries it was made from are that meal: planned on their own day, it shows as eaten
  await db.update(diaryEntries).set({ savedMealId: row.id }).where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.id, input.entryIds)))
  return row
}

export async function listSavedMeals(db: Db, userId: string) {
  const rows = await db.select().from(savedMeals).where(eq(savedMeals.userId, userId)).orderBy(desc(savedMeals.createdAt))
  return rows.map((m) => ({
    ...m,
    totals: sumNutrients(m.items.map((i) => ({ nutrients: nutrientsFor(basisFromSnapshot(i.snapshot), { amount: i.amount, unit: i.unit }).nutrients }))),
  }))
}

/** Its foods keep the data they were saved with; one added takes the catalogue's. Days it was logged on stay. */
export async function updateSavedMeal(db: Db, userId: string, id: string, input: z.infer<typeof updateSavedMealSchema>) {
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const mine = and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))
  const [m] = await db.select().from(savedMeals).where(mine).limit(1)
  if (!m) throw notFound('saved meal')
  const items: SavedMealItem[] = []
  for (const { at, foodId, amount, unit } of input.items) {
    const kept = at === undefined ? undefined : m.items[at]
    if (!kept && !foodId) throw notFound('food of the saved meal')
    const snapshot = kept?.snapshot ?? snapshotFromFood(await getFood(db, userId, foodId ?? ''))
    // refuses a unit this food does not have (422)
    computeEntry(snapshot, amount, unit)
    items.push({ foodId: kept ? kept.foodId : snapshot.foodId, recipeId: kept?.recipeId ?? null, name: kept?.name ?? snapshot.name, snapshot, amount, unit })
  }
  const [row] = await db.update(savedMeals).set({ name: input.name, items }).where(mine).returning()
  return row
}

/** The same foods under another name; days logged and the meal plan stay with the one it was made from. */
export async function duplicateSavedMeal(db: Db, userId: string, id: string, name: string) {
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const [m] = await db.select().from(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))).limit(1)
  if (!m) throw notFound('saved meal')
  const [row] = await db.insert(savedMeals).values({ userId, name, items: m.items }).returning()
  return row
}

export async function deleteSavedMeal(db: Db, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const r = await db.delete(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))).returning({ id: savedMeals.id })
  if (!r.length) throw notFound('saved meal')
  // a deleted meal leaves the meal plan too
  const [u] = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1)
  const plan = u?.settings.mealPlan
  if (plan?.some((p) => p.mealId === id))
    await db.update(users).set({ settings: { ...u.settings, mealPlan: plan.filter((p) => p.mealId !== id) } }).where(eq(users.id, userId))
}

export async function logSavedMeal(db: Db, user: User, id: string, date: string, slot: string) {
  assertSlot(user, slot)
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const [m] = await db.select().from(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, user.id))).limit(1)
  if (!m) throw notFound('saved meal')
  const out: DiaryEntry[] = []
  for (const i of m.items) {
    const computed = computeEntry(i.snapshot, i.amount, i.unit)
    const [row] = await db
      .insert(diaryEntries)
      .values({
        userId: user.id, date, mealSlot: slot, position: await nextPosition(db, user.id, date, slot),
        foodId: i.foodId, recipeId: i.recipeId, savedMealId: m.id, sourceKind: 'saved_meal', name: i.name, brand: i.snapshot.brand,
        amount: i.amount, unit: i.unit, ...computed, snapshot: i.snapshot,
      })
      .returning()
    out.push(row)
  }
  return out
}

type MealInput = z.infer<typeof logMealInput>
/** Thrown to take a dry run's rows back out. */
class DryRun extends Error {}

/** What a person sees of the rows before they agree: a food or a recipe edited since gives another. */
const digestOf = (rows: DiaryEntry[]) =>
  createHash('sha256')
    .update(JSON.stringify(rows.map((r) => [r.date, r.mealSlot, r.name, r.brand, r.amount, r.unit, Object.entries(r.nutrients).sort(([a], [b]) => (a < b ? -1 : 1))])))
    .digest('base64url')
    .slice(0, 16)

/**
 * Logs several things into one meal, all or nothing. A dry run writes the same rows and takes them
 * back, so what it answers is what a save would log, down to the rounding. A save given the dry
 * run's `digest` is refused when a food, recipe or saved meal has changed since.
 */
export async function logMeal(db: Db, user: User, { date, mealSlot, items, dryRun, digest: agreed }: MealInput): Promise<{ rows: DiaryEntry[]; digest: string }> {
  const out: DiaryEntry[] = []
  try {
    await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as Db
      for (const [n, i] of items.entries()) {
        try {
          if (i.savedMealId) {
            const rows = await logSavedMeal(tx, user, i.savedMealId, date, mealSlot)
            if (!rows.length) throw new HttpError(400, 'nothing_to_log', 'This saved meal is empty')
            out.push(...rows)
            continue
          }
          const sourceKind = i.recipeId ? 'recipe' : i.custom ? 'custom' : 'search'
          const portion = i.custom ? { amount: 1, unit: 'serving' } : { amount: i.amount, unit: i.unit }
          out.push(await addEntry(tx, user, { date, mealSlot, sourceKind, ...portion, foodId: i.foodId, recipeId: i.recipeId, custom: i.custom, estimated: i.estimated }))
        } catch (e) {
          // which of them it was, for a caller that sent several
          const r = refusal(e)
          throw r ? new HttpError(r.status, r.code, `Item ${n + 1}: ${r.message}`, r.details) : e
        }
      }
      if (dryRun) throw new DryRun()
      if (agreed && agreed !== digestOf(out)) throw new HttpError(409, 'changed', 'A food, recipe or saved meal in this meal has changed since')
    })
  } catch (e) {
    if (!(e instanceof DryRun)) throw e
  }
  return { rows: out, digest: digestOf(out) }
}
