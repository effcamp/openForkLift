// The local food catalogue: storage, search, barcode lookup, duplicates and contributions.

import { and, desc, eq, getTableColumns, inArray, isNull, notLike, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { foodBarcodes, foods, recentSearches } from '@/db/schema'
import { allBarcodeKeys, normalizeBarcode, type BarcodeFormat } from '@/lib/barcode'
import { cleanNutrients, completeness } from '@/lib/nutrients/registry'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { LICENSES } from '../sources/licenses'
import { barcodeProviders, searchProvider } from '../sources/registry'
import { ProviderError, type NormalizedFood } from '../sources/types'
import { englishFor, vietnameseTokens } from './terms'
import { dedupeKey, searchKey } from './text'

export type Food = typeof foods.$inferSelect

// ------------------------------------------------------------------ storage --

// USDA leaves carbohydrate out of plain meat and fish because there is none to measure. Shown as
// "?" that only adds noise, so it is stored as a derived 0. Breaded or marinated items in these
// categories list their carbs, so they are untouched. Migration 0008 did the same for old rows.
const ZERO_CARB_CATEGORY = /^(Poultry|Beef|Pork|Lamb, Veal, and Game|Finfish and Shellfish) Products$/

export function fillKnownZeros(f: NormalizedFood): Pick<NormalizedFood, 'nutrients' | 'nutrientFlags'> {
  const n = f.nutrients
  if (
    f.source !== 'usda' ||
    !f.category ||
    !ZERO_CARB_CATEGORY.test(f.category) ||
    n.carbohydrate !== undefined ||
    n.protein === undefined
  )
    return f
  return { nutrients: { ...n, carbohydrate: 0 }, nutrientFlags: { ...f.nutrientFlags, carbohydrate: 'derived' } }
}

function toRow(raw: NormalizedFood, importRunId: number | null) {
  const f = { ...raw, ...fillKnownZeros(raw) }
  return {
    source: f.source,
    sourceId: f.sourceId,
    name: f.name,
    brand: f.brand,
    category: f.category,
    barcode: f.barcode,
    basisUnit: f.basisUnit,
    nutrients: f.nutrients,
    nutrientFlags: f.nutrientFlags,
    density: f.density,
    servings: f.servings,
    defaultServingId: f.defaultServingId,
    packageQuantity: f.packageQuantity,
    packageUnit: f.packageUnit,
    ingredientsText: f.ingredientsText,
    imageUrl: f.imageUrl,
    imageLicense: f.imageLicense,
    license: f.license,
    attribution: f.attribution,
    sourceUrl: f.sourceUrl,
    language: f.language,
    completeness: completeness(f.nutrients),
    qualityFlags: f.qualityFlags,
    scores: f.scores ?? {},
    names: f.names ?? {},
    // every language's name finds the food: "lait" finds the carton labelled "Milch"
    searchText: searchKey(
      f.name,
      f.brand,
      ...(f.synonyms ?? []),
      ...new Set(Object.values(f.names ?? {}).filter(n => n && n !== f.name))
    ).slice(0, 2000),
    importRunId,
    importedAt: new Date(),
    sourceUpdatedAt: f.sourceUpdatedAt,
    updatedAt: new Date()
  }
}

/**
 * Insert or update records by (source, source_id). Safe to rerun: an unchanged record is
 * rewritten with the same values, a changed one is updated, nothing is duplicated.
 * Diary entries keep their own snapshots, so updates never alter history.
 */
export async function upsertFoods(
  db: Db,
  list: NormalizedFood[],
  importRunId: number | null = null
): Promise<{ id: string; sourceId: string }[]> {
  if (list.length === 0) return []
  // de-duplicate within the batch: ON CONFLICT cannot touch the same row twice
  const byKey = new Map<string, NormalizedFood>()
  for (const f of list) byKey.set(`${f.source}:${f.sourceId}`, f)
  const rows = [...byKey.values()].map(f => toRow(f, importRunId))
  const excluded = (col: string) => sql.raw(`excluded."${col}"`)
  const out = await db
    .insert(foods)
    .values(rows)
    .onConflictDoUpdate({
      target: [foods.source, foods.sourceId],
      set: {
        name: excluded('name'),
        brand: excluded('brand'),
        category: excluded('category'),
        barcode: excluded('barcode'),
        basisUnit: excluded('basis_unit'),
        nutrients: excluded('nutrients'),
        nutrientFlags: excluded('nutrient_flags'),
        density: excluded('density'),
        servings: excluded('servings'),
        defaultServingId: excluded('default_serving_id'),
        packageQuantity: excluded('package_quantity'),
        packageUnit: excluded('package_unit'),
        ingredientsText: excluded('ingredients_text'),
        imageUrl: excluded('image_url'),
        imageLicense: excluded('image_license'),
        scores: excluded('scores'),
        // names merge: a re-import adds languages, never drops the ones another import gave it
        names: sql`${foods.names} || excluded.names`,
        license: excluded('license'),
        attribution: excluded('attribution'),
        sourceUrl: excluded('source_url'),
        language: excluded('language'),
        completeness: excluded('completeness'),
        qualityFlags: excluded('quality_flags'),
        searchText: excluded('search_text'),
        importRunId: excluded('import_run_id'),
        importedAt: excluded('imported_at'),
        sourceUpdatedAt: excluded('source_updated_at'),
        updatedAt: excluded('updated_at')
      }
    })
    .returning({ id: foods.id, sourceId: foods.sourceId, source: foods.source })

  const idByKey = new Map(out.map(r => [`${r.source}:${r.sourceId}`, r.id]))
  const codes: { barcode: string; foodId: string }[] = []
  for (const f of byKey.values()) {
    const id = idByKey.get(`${f.source}:${f.sourceId}`)
    if (!id) continue
    for (const b of new Set([f.barcode, ...f.barcodeAliases].filter(Boolean) as string[]))
      codes.push({ barcode: b, foodId: id })
  }
  if (codes.length) await db.insert(foodBarcodes).values(codes).onConflictDoNothing()
  return out.map(r => ({ id: r.id, sourceId: r.sourceId }))
}

/** A food the user may see: public and active, or their own contribution. */
function visibleTo(userId: string): SQL {
  return or(eq(foods.status, 'active'), eq(foods.createdBy, userId))!
}

export async function getFood(db: Db, userId: string, id: string): Promise<Food> {
  if (!z.uuid().safeParse(id).success) throw notFound('food')
  const [f] = await db
    .select()
    .from(foods)
    .where(and(eq(foods.id, id), visibleTo(userId)))
    .limit(1)
  if (!f) throw notFound('food')
  return f
}

// ------------------------------------------------------------------- search --

export const searchSchema = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  /** 'protein': the most protein per kcal first (among foods that match) */
  sort: z.enum(['relevance', 'protein']).default('relevance'),
  source: z
    .string()
    .optional()
    .transform(s => (s ? s.split(',').filter(x => ['usda', 'off', 'csv', 'user'].includes(x)) : undefined)),
  hasBarcode: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => (v === undefined ? undefined : v === 'true')),
  complete: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => v === 'true'),
  category: z.string().trim().max(80).optional(),
  /** only products this user added */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => v === 'true')
})
export type SearchInput = z.infer<typeof searchSchema>

const escapeLike = (s: string) => s.replace(/[\\%_]/g, c => '\\' + c)

/** Catalogue categories with how many foods each holds, largest first (for browsing). */
export async function foodCategories(db: Db, userId: string) {
  const rows = await db
    .select({ category: foods.category, n: sql<number>`count(*)::int` })
    .from(foods)
    .where(and(visibleTo(userId), isNull(foods.duplicateOf), sql`${foods.category} is not null`))
    .groupBy(foods.category)
    .orderBy(sql`count(*) desc`)
    .limit(40)
  return rows.filter(r => r.n >= 2).map(r => ({ name: r.category as string, count: r.n }))
}

// Forms nobody means unless they type them: sorted after the plain food.
const STOPWORDS = new Set([
  'of',
  'the',
  'and',
  'with',
  'a',
  'an',
  'de',
  'di',
  'da',
  'do',
  'du',
  'des',
  'del',
  'della',
  'dei',
  'd',
  'la',
  'le',
  'les',
  'el',
  'il',
  'lo',
  'et',
  'e',
  'y',
  'con',
  'avec',
  'com',
  'mit',
  'und',
  'der',
  'die',
  'das',
  'von'
])
// Vietnamese searches: unaccented syllables collide with most of the list above (la = lá leaf, le = lê pear,
// da = da skin, do = đỏ red, de = dê goat, di = dì, du = đu đủ, d = đ, lo = lò/lọ, e = ê, y = ý, con = con
// classifier, com = cơm rice), so only words that cannot be Vietnamese food words stay:
//   va (và, and), voi (với, with), and English of / the / and / with (people mix English in).
// Left out on purpose: "an" (ăn, to eat: "đồ ăn vặt") and "a" (à/á).
const STOPWORDS_VI = new Set(['va', 'voi', 'of', 'the', 'and', 'with'])
// Whole words (plural and -d forms too), so "pie" never hits "pieces".
const UNUSUAL = [
  'dried',
  'dehydrated',
  'powder',
  'freeze',
  'frozen',
  'canned',
  'babyfood',
  'infant',
  'imitation',
  'juice',
  'nectar',
  'sauce',
  'chip',
  'overripe',
  'unripe',
  'sweetened',
  'concentrate',
  'strained',
  'fried',
  'coated',
  'breaded',
  'cake',
  'patty',
  'patties',
  'sandwich',
  'salad',
  'stick',
  'scalloped',
  'flavored',
  'pie',
  'soup',
  'casserole',
  'dip',
  'melon',
  'nugget',
  'alaska',
  'getrocknet',
  'gedorrt',
  'paniert',
  'frittiert'
]
// Words that mark the everyday version of a food; more of them ranks higher (English and Swiss German).
const STAPLE = [
  'raw',
  'whole',
  'plain',
  'fresh',
  'breast',
  'rolled',
  'ripe',
  'skinless',
  'boneless',
  'brewed',
  'roh',
  'nature',
  'naturell'
]
// a few foods have an everyday kind that is not a general word: rice is usually white, an egg a whole one
const STAPLE_FOR: Record<string, string[]> = {
  rice: ['white'],
  reis: ['poliert'],
  egg: ['whole'],
  eggs: ['whole'],
  ei: ['whole']
}
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `locale`: the person's language, so a record named in that language (Swiss database) ranks by that name. */
export async function searchFoods(
  db: Db,
  userId: string,
  input: SearchInput,
  locale?: string
): Promise<{ items: Food[]; hasMore: boolean }> {
  const key = searchKey(input.q)
  const where: SQL[] = [visibleTo(userId), isNull(foods.duplicateOf)]
  if (input.source?.length) where.push(inArray(foods.source, input.source as Food['source'][]))
  if (input.hasBarcode !== undefined)
    where.push(input.hasBarcode ? sql`${foods.barcode} is not null` : isNull(foods.barcode))
  if (input.complete) where.push(sql`${foods.completeness} >= 0.75`)
  if (input.category) where.push(sql`${foods.category} ilike ${'%' + escapeLike(input.category) + '%'}`)
  if (input.mine) where.push(eq(foods.createdBy, userId))

  // protein per kcal; rows with almost no energy (broken records, water) do not get to win
  const energyCol = sql`(${foods.nutrients} ->> 'energy')::float`
  const proteinDensity = sql`(case when ${energyCol} >= 10 then (${foods.nutrients} ->> 'protein')::float / ${energyCol} end) desc nulls last`
  let order: SQL[]
  if (key) {
    // connecting words never have to match ("petto di pollo", "flocons d'avoine", "milk of ...")
    const words = key.split(' ').filter(t => t.length > 0)
    const stop = locale === 'vi' ? STOPWORDS_VI : STOPWORDS
    const content = words.filter(t => !stop.has(t))
    const picked = content.length ? content : words
    const tokens = (locale === 'vi' ? vietnameseTokens(picked) : picked).slice(0, 8)
    const like = (w: string) => sql`${foods.searchText} like ${'%' + escapeLike(w) + '%'}`
    // each word, or its English equivalent ("haferflocken" -> "oats"), must appear
    const allTokens = sql.join(
      tokens.map(t => {
        const alts = englishFor(t, locale).map(a => sql.join(a.split(' ').map(like), sql` and `))
        return alts.length
          ? sql`(${like(t)} or ${sql.join(
              alts.map(a => sql`(${a})`),
              sql` or `
            )})`
          : like(t)
      }),
      sql` and `
    )
    // the same query in English, for ranking
    const en = tokens.map(t => englishFor(t, locale)[0] ?? t).join(' ')
    // token match OR trigram word similarity, so "protien" still finds "protein"
    where.push(sql`((${allTokens}) or word_similarity(${key}, ${foods.searchText}) >= 0.45)`)
    const first = englishFor(tokens[0], locale)[0] ?? tokens[0]
    const unusual = UNUSUAL.filter(w => !key.includes(w.slice(0, 5)))
    const staple = [...STAPLE, ...(STAPLE_FOR[tokens[0]] ?? [])].filter(w => !key.includes(w))
    // names compared without commas, word by word: "chicken breast" is the start of "Chicken, breast, raw",
    // and "salmon" is not the start of "Salmonberries"
    const plain = sql`regexp_replace(${foods.searchText}, ',', '', 'g')`
    const startsWith = (w: string) => sql`${plain} ~ ${'^' + reEscape(w) + '(s|es)?\\M'}`
    order = [
      sql`(case when ${allTokens} then 1 else 0 end) desc`,
      // lifters ask "which of these gives me the most protein for the calories?"
      ...(input.sort === 'protein' ? [proteinDensity] : []),
      // what this person actually eats beats any catalogue guess
      sql`(select count(*) from nutrition.diary_entries de where de.user_id = ${userId} and de.food_id = ${foods.id} and de.date > current_date - 120) desc`,
      // the plain food first: "chicken breast" means the meat, not fried coated breast or a salad, unless asked for
      ...(unusual.length
        ? [
            sql`(case when ${foods.searchText} ~ ${'\\m(' + unusual.join('|') + ')(s|es|d|ed)?\\M'} then 1 else 0 end) asc`
          ]
        : []),
      // what was typed beats its translation: "Haferflocken" lists the Swiss record before "Oats";
      // in French "pomme" is the name of an apple, not the start of "Pommes frites"
      sql`(case when ${locale && locale !== 'en' ? sql`lower(${locale === 'zh-Hant' ? sql`coalesce(${foods.names} ->> 'zh-Hant', ${foods.names} ->> 'zh-TW')` : sql`${foods.names} ->> ${locale}`}) ~ ${'^' + reEscape(input.q.trim().toLowerCase()) + '(s|es)?\\s*(,|\\(|$)'}` : sql`false`} then 3 when ${startsWith(key)} then 2 when ${startsWith(en)} then 1 else 0 end) desc`,
      // "milk whole" should list milk before "yogurt, whole milk": the name starts with the first word
      sql`(case when ${startsWith(tokens[0])} or ${startsWith(first)} then 1 else 0 end) desc`,
      // the everyday form: "chicken" means a raw breast, "oats" rolled, "banana" ripe, not overripe
      ...(staple.length ? [sql`regexp_count(${foods.searchText}, ${'\\m(' + staple.join('|') + ')\\M'}) desc`] : []),
      sql`greatest(word_similarity(${key}, ${foods.searchText}), word_similarity(${en}, ${foods.searchText})) desc`,
      sql`length(${foods.searchText}) asc`,
      desc(foods.completeness)
    ]
  } else {
    order = [...(input.sort === 'protein' ? [proteinDensity] : []), desc(foods.completeness), sql`${foods.name}`]
  }
  if (!key) {
    const rows = await db
      .select()
      .from(foods)
      .where(and(...where))
      .orderBy(...order)
      .limit(input.pageSize + 1)
      .offset((input.page - 1) * input.pageSize)
    return { items: rows.slice(0, input.pageSize), hasMore: rows.length > input.pageSize }
  }
  // the same food from three USDA datasets ("Broccoli, raw" x3) shows once, the best-ranked copy.
  // Done in SQL so page 2 continues where page 1 stopped instead of repeating hidden copies.
  // a final tiebreak keeps equally good results in the same order on every page
  const ranking = sql.join([...order, sql`${foods.id}`], sql`, `)
  const ranked = db
    .select({ ...getTableColumns(foods), pos: sql<number>`row_number() over (order by ${ranking})`.as('pos') })
    .from(foods)
    .where(and(...where))
    .as('ranked')
  const copies = db
    .select({
      ...Object.fromEntries(Object.keys(getTableColumns(foods)).map(k => [k, ranked[k as keyof typeof ranked]])),
      pos: ranked.pos,
      copy: sql<number>`row_number() over (partition by ${ranked.searchText} order by ${ranked.pos})`.as('copy')
    })
    .from(ranked)
    .as('copies')
  const rows = await db
    .select()
    .from(copies)
    .where(sql`${copies.copy} = 1`)
    .orderBy(copies.pos)
    .limit(input.pageSize + 1)
    .offset((input.page - 1) * input.pageSize)
  const items = rows.map(({ copy: _c, pos: _p, ...f }) => f as Food)
  return { items: items.slice(0, input.pageSize), hasMore: items.length > input.pageSize }
}

export async function rememberSearch(db: Db, userId: string, q: string) {
  const query = q.trim().slice(0, 120)
  if (query.length < 2) return
  await db
    .insert(recentSearches)
    .values({ userId, query })
    .onConflictDoUpdate({ target: [recentSearches.userId, recentSearches.query], set: { createdAt: new Date() } })
  // keep the newest 15
  await db.execute(sql`
    delete from recent_searches where user_id = ${userId} and id not in (
      select id from recent_searches where user_id = ${userId} order by created_at desc limit 15)`)
}

export async function recentSearchList(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ q: recentSearches.query })
    .from(recentSearches)
    .where(eq(recentSearches.userId, userId))
    .orderBy(desc(recentSearches.createdAt))
    .limit(15)
  return rows.map(r => r.q)
}

/** Explicit search of a live provider (never per keystroke). Results are stored locally so they get stable ids. */
export async function searchExternal(
  db: Db,
  userId: string,
  providerId: string,
  q: string,
  opts: { countryTag?: string } = {}
): Promise<Food[]> {
  const p = searchProvider(providerId)
  if (!p?.search) throw new HttpError(400, 'provider_unavailable', 'This provider is not enabled on this server')
  if (q.trim().length < 2) return []
  let found: NormalizedFood[]
  try {
    found = await p.search(q.trim(), { pageSize: 20, countryTag: opts.countryTag })
  } catch (e) {
    throw providerHttpError(e)
  }
  if (!p.persistable || found.length === 0) return []
  const ids = await upsertFoods(db, found)
  const rows = await db
    .select()
    .from(foods)
    .where(
      and(
        inArray(
          foods.id,
          ids.map(i => i.id)
        ),
        visibleTo(userId)
      )
    )
  const order = new Map(ids.map((r, i) => [r.id, i]))
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
}

function providerHttpError(e: unknown): HttpError {
  if (e instanceof ProviderError) {
    const status =
      e.kind === 'rate_limited' ? 429 : e.kind === 'not_configured' ? 400 : e.kind === 'timeout' ? 504 : 502
    return new HttpError(status, `provider_${e.kind}`, e.message)
  }
  return new HttpError(502, 'provider_error', (e as Error).message)
}

// ------------------------------------------------------------------ barcode --

export type BarcodeResult =
  | { status: 'found'; origin: 'local' | 'provider'; provider?: string; food: Food }
  | { status: 'found_transient'; provider: string; food: NormalizedFood }
  | { status: 'not_found'; barcode: string; providerErrors: string[] }
  | { status: 'invalid' }

const negativeCache = new Map<string, number>()
const inflight = new Map<string, Promise<BarcodeResult>>()
const NEGATIVE_TTL = 10 * 60_000

export function clearBarcodeCaches() {
  negativeCache.clear()
  inflight.clear()
}

async function localBarcode(db: Db, userId: string, keys: string[]): Promise<Food | null> {
  const rows = await db
    .select({ food: foods })
    .from(foodBarcodes)
    .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
    .where(and(inArray(foodBarcodes.barcode, keys), visibleTo(userId)))
    // your own product first (a copy you filled in wins over the catalogue's gaps), then originals, then the most complete
    .orderBy(
      sql`(case when ${foods.createdBy} = ${userId} then 0 else 1 end)`,
      sql`(case when ${foods.duplicateOf} is null then 0 else 1 end)`,
      desc(foods.completeness)
    )
    .limit(1)
  return rows[0]?.food ?? null
}

/**
 * Local catalogue first; then each configured provider once. Concurrent scans of the same
 * code share one request, and misses are remembered for ten minutes so a product that is
 * not in Open Food Facts is not re-queried on every scan.
 */
export async function lookupBarcode(
  db: Db,
  userId: string,
  raw: string,
  format?: BarcodeFormat
): Promise<BarcodeResult> {
  const n = normalizeBarcode(raw, format)
  if (!n) return { status: 'invalid' }
  const keys = allBarcodeKeys(n)
  const local = await localBarcode(db, userId, keys)
  if (local) return { status: 'found', origin: 'local', food: local }

  const neg = negativeCache.get(n.canonical)
  if (neg && neg > Date.now()) return { status: 'not_found', barcode: n.canonical, providerErrors: [] }

  const pending = inflight.get(n.canonical)
  if (pending) return pending
  const p = (async (): Promise<BarcodeResult> => {
    const errors: string[] = []
    for (const provider of barcodeProviders()) {
      if (!provider.lookupBarcode) continue
      try {
        const found = await provider.lookupBarcode(n.canonical)
        if (!found) continue
        if (!provider.persistable) return { status: 'found_transient', provider: provider.name, food: found }
        if (!found.barcode) found.barcode = n.canonical
        found.barcodeAliases = [...new Set([...found.barcodeAliases, ...keys])]
        await upsertFoods(db, [found])
        const stored = await localBarcode(db, userId, keys)
        if (stored) return { status: 'found', origin: 'provider', provider: provider.name, food: stored }
      } catch (e) {
        errors.push(e instanceof ProviderError ? `${e.provider}: ${e.message}` : String((e as Error).message))
      }
    }
    // only cache a clean miss; a provider error should be retried
    if (errors.length === 0) negativeCache.set(n.canonical, Date.now() + NEGATIVE_TTL)
    return { status: 'not_found', barcode: n.canonical, providerErrors: errors }
  })()
  inflight.set(n.canonical, p)
  try {
    return await p
  } finally {
    inflight.delete(n.canonical)
  }
}

// --------------------------------------------------------------- duplicates --

/**
 * Candidate duplicates of a record: same barcode from another source, or same normalised
 * name+brand with energy within 10 %. Similar names alone never count. Nothing is merged
 * automatically; a moderator confirms with markDuplicate().
 */
export async function findDuplicates(db: Db, userId: string, id: string): Promise<Food[]> {
  const f = await getFood(db, userId, id)
  const out = new Map<string, Food>()
  const codes = (
    await db.select({ b: foodBarcodes.barcode }).from(foodBarcodes).where(eq(foodBarcodes.foodId, f.id))
  ).map(r => r.b)
  if (codes.length) {
    const rows = await db
      .selectDistinct({ food: foods })
      .from(foodBarcodes)
      .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
      .where(and(inArray(foodBarcodes.barcode, codes), sql`${foods.id} <> ${f.id}`, visibleTo(userId)))
    for (const r of rows) out.set(r.food.id, r.food)
  }
  const key = dedupeKey(f.name, f.brand)
  const similar = await db
    .select()
    .from(foods)
    .where(
      and(sql`${foods.id} <> ${f.id}`, visibleTo(userId), sql`similarity(${foods.searchText}, ${f.searchText}) > 0.6`)
    )
    .limit(50)
  for (const s of similar) {
    if (dedupeKey(s.name, s.brand) !== key) continue
    const e1 = f.nutrients.energy
    const e2 = s.nutrients.energy
    if (e1 === undefined || e2 === undefined) continue
    if (Math.abs(e1 - e2) <= 0.1 * Math.max(e1, e2, 1)) out.set(s.id, s)
  }
  return [...out.values()]
}

export async function markDuplicate(db: Db, id: string, duplicateOf: string | null) {
  if (id === duplicateOf) throw new HttpError(400, 'invalid', 'A record cannot duplicate itself')
  const [r] = await db.update(foods).set({ duplicateOf, updatedAt: new Date() }).where(eq(foods.id, id)).returning()
  if (!r) throw notFound('food')
  return r
}

// ------------------------------------------------------------- contributions --

const servingInput = z.object({
  label: z.string().trim().min(1).max(80),
  quantity: z.number().positive().max(100000),
  unit: z.enum(['g', 'ml'])
})

export const contributionSchema = z.object({
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(120).nullish(),
  category: z.string().trim().max(120).nullish(),
  barcode: z.string().trim().max(20).nullish(),
  basisUnit: z.enum(['g', 'ml']),
  /** per 100 g / 100 ml, canonical units; leave a nutrient out when the label does not state it */
  nutrients: z.record(z.string(), z.number().min(0).max(100000)),
  servings: z.array(servingInput).max(10).default([]),
  packageQuantity: z.number().positive().max(1_000_000).nullish(),
  density: z.number().positive().max(5).nullish(),
  ingredientsText: z.string().max(4000).nullish(),
  /** a copy of a catalogue food, filled in by hand (TestFlight: "copy and edit it as your own"): it may share the barcode */
  copyOf: z.string().uuid().nullish()
})

export async function contributeFood(db: Db, user: User, input: z.infer<typeof contributionSchema>): Promise<Food> {
  let bc = null
  if (input.barcode) {
    bc = normalizeBarcode(input.barcode)
    if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
    const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
    // a copy may keep the barcode of the food it copies; your own product with it stays one of a kind
    if (existing && !(input.copyOf && existing.createdBy !== user.id))
      throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  }
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const quality = energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : []
  const servings = input.servings.map((s, i) => ({ id: `s${i + 1}`, ...s }))
  const [row] = await db
    .insert(foods)
    .values({
      source: 'user',
      sourceId: crypto.randomUUID(),
      name: input.name,
      brand: input.brand ?? null,
      category: input.category ?? null,
      barcode: bc?.canonical ?? null,
      basisUnit: input.basisUnit,
      nutrients,
      nutrientFlags: {},
      density: input.density ?? null,
      servings,
      defaultServingId: servings[0]?.id ?? null,
      packageQuantity: input.packageQuantity ?? null,
      packageUnit: input.packageQuantity ? input.basisUnit : null,
      ingredientsText: input.ingredientsText ?? null,
      license: LICENSES.user.id,
      attribution: LICENSES.user.attribution,
      completeness: completeness(nutrients),
      qualityFlags: quality,
      // admins publish directly; everyone else waits for review but can use it right away
      status: user.role === 'admin' ? 'active' : 'pending',
      createdBy: user.id,
      searchText: searchKey(input.name, input.brand)
    })
    .returning()
  if (bc)
    await db
      .insert(foodBarcodes)
      .values(allBarcodeKeys(bc).map(b => ({ barcode: b, foodId: row.id })))
      .onConflictDoNothing()
  return row
}

async function ownFood(db: Db, user: User, id: string) {
  const [f] = await db
    .select()
    .from(foods)
    .where(and(eq(foods.id, id), eq(foods.source, 'user')))
    .limit(1)
  if (!f || (f.createdBy !== user.id && user.role !== 'admin'))
    throw new HttpError(404, 'not_found', 'No food of yours with this id')
  return f
}

/** Change a product you added. Others see the change after review again, unless an admin made it. */
export async function updateContribution(
  db: Db,
  user: User,
  id: string,
  input: z.infer<typeof contributionSchema>
): Promise<Food> {
  const before = await ownFood(db, user, id)
  let bc = null
  if (input.barcode) {
    bc = normalizeBarcode(input.barcode)
    if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
    const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
    if (existing && existing.id !== id)
      throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  }
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const servings = input.servings.map((s, i) => ({ id: `s${i + 1}`, ...s }))
  const [row] = await db
    .update(foods)
    .set({
      name: input.name,
      brand: input.brand ?? null,
      category: input.category ?? null,
      barcode: bc?.canonical ?? null,
      basisUnit: input.basisUnit,
      nutrients,
      density: input.density ?? null,
      servings,
      defaultServingId: servings[0]?.id ?? null,
      packageQuantity: input.packageQuantity ?? null,
      packageUnit: input.packageQuantity ? input.basisUnit : null,
      ingredientsText: input.ingredientsText ?? before.ingredientsText,
      completeness: completeness(nutrients),
      qualityFlags: energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : [],
      status: user.role === 'admin' ? before.status : 'pending',
      searchText: searchKey(input.name, input.brand),
      updatedAt: new Date()
    })
    .where(eq(foods.id, id))
    .returning()
  await db.delete(foodBarcodes).where(eq(foodBarcodes.foodId, id))
  if (bc)
    await db
      .insert(foodBarcodes)
      .values(allBarcodeKeys(bc).map(b => ({ barcode: b, foodId: id })))
      .onConflictDoNothing()
  return row
}

/** Delete a product you added. Diary entries keep their own copy of the values, so no day changes. */
export async function deleteContribution(db: Db, user: User, id: string) {
  await ownFood(db, user, id)
  await db.delete(foods).where(eq(foods.id, id))
}

export async function pendingContributions(db: Db) {
  // own foods brought over from another app are private: they are not offered for review
  return db
    .select()
    .from(foods)
    .where(and(eq(foods.status, 'pending'), notLike(foods.sourceId, 'import:%')))
    .orderBy(foods.createdAt)
    .limit(200)
}

export async function reviewContribution(db: Db, id: string, decision: 'approve' | 'reject', note: string | null) {
  const [r] = await db
    .update(foods)
    .set({ status: decision === 'approve' ? 'active' : 'rejected', reviewNote: note, updatedAt: new Date() })
    .where(and(eq(foods.id, id), eq(foods.source, 'user')))
    .returning()
  if (!r) throw notFound('contribution')
  return r
}

/** API shape of a catalogue record. */
export function foodDto(f: Food) {
  const { searchText: _s, importRunId: _r, ...rest } = f
  return rest
}
