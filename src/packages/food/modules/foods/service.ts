// The local food catalogue: storage, search, barcode lookup, duplicates and contributions.

import { and, desc, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries, favouriteFoods, foodBarcodes, foodNames, foodNotes, foodPictures, foods, pantryItems, recentSearches, userServings, volumeWeights, type FoodSource } from '@/db/schema'
import { allBarcodeKeys, normalizeBarcode, type BarcodeFormat } from '@forklift/contract/food/barcode'
import { cleanNutrients, completeness } from '@/lib/nutrients/registry'
import { energyLooksInconsistent, type Serving } from '@/lib/nutrients/calc'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/user'
import { LICENSES } from '../sources/licenses'
import { barcodeProviders, searchProvider } from '../sources/registry'
import { ProviderError, type NormalizedFood } from '../sources/types'
import { leaveRecipes } from '../recipes/ingredients'
import { keepUnitsInUse } from './inUse'
import { englishFor } from './terms'
import { namedLike } from './names'
import { dedupeKey, sameFoodKey, searchKey } from './text'
import { corrected, foundLike, mealsWith, moveFood, portionsOf, standsFor } from './version'
import type { contributionSchema, searchFoodsInput } from '@forklift/contract/food/schemas'
import { CONNECTING, singular, type Called } from '@forklift/core/food-names'
import { addDays } from '@forklift/core/time'
import { clientToday } from '@/server/today'

export type Food = typeof foods.$inferSelect

// ------------------------------------------------------------------ storage --

// USDA leaves carbohydrate out of plain meat and fish because there is none to measure. Shown as
// "?" that only adds noise, so it is stored as a derived 0. Breaded or marinated items in these
// categories list their carbs, so they are untouched. Migration 0008 did the same for old rows.
const ZERO_CARB_CATEGORY = /^(Poultry|Beef|Pork|Lamb, Veal, and Game|Finfish and Shellfish) Products$/

export function fillKnownZeros(f: NormalizedFood): Pick<NormalizedFood, 'nutrients' | 'nutrientFlags'> {
  const n = f.nutrients
  if (f.source !== 'usda' || !f.category || !ZERO_CARB_CATEGORY.test(f.category) || n.carbohydrate !== undefined || n.protein === undefined) return f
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
    searchText: searchKey(f.name, f.brand, ...(f.synonyms ?? []), ...new Set(Object.values(f.names ?? {}).filter((n) => n && n !== f.name))).slice(0, 2000),
    sameAs: sameFoodKey(f.name, f.brand) || null,
    popularity: f.popularity ?? 0,
    importRunId,
    importedAt: new Date(),
    sourceUpdatedAt: f.sourceUpdatedAt,
    updatedAt: new Date(),
  }
}

/**
 * Insert or update records by (source, source_id). Safe to rerun: an unchanged record is
 * rewritten with the same values, a changed one is updated, nothing is duplicated.
 * Diary entries keep their own snapshots, so updates never alter history.
 * `changedOnly` leaves a stored row alone when the source has not changed it since (and leaves it
 * out of the answer), so refreshing a large dataset does not rewrite all of it.
 */
export async function upsertFoods(db: Db, list: NormalizedFood[], importRunId: number | null = null, opts: { changedOnly?: boolean } = {}): Promise<{ id: string; sourceId: string }[]> {
  if (list.length === 0) return []
  // de-duplicate within the batch: ON CONFLICT cannot touch the same row twice
  const byKey = new Map<string, NormalizedFood>()
  for (const f of list) byKey.set(`${f.source}:${f.sourceId}`, f)
  const rows = (await keepUnitsInUse(db, [...byKey.values()])).map((f) => toRow(f, importRunId))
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
        sameAs: excluded('same_as'),
        // a live lookup doesn't say how often a product is scanned
        popularity: sql`greatest(${foods.popularity}, excluded.popularity)`,
        importRunId: excluded('import_run_id'),
        importedAt: excluded('imported_at'),
        sourceUpdatedAt: excluded('source_updated_at'),
        updatedAt: excluded('updated_at'),
      },
      ...(opts.changedOnly ? { setWhere: sql`${foods.sourceUpdatedAt} is distinct from excluded.source_updated_at or ${foods.sameAs} is null` } : {}),
    })
    .returning({ id: foods.id, sourceId: foods.sourceId, source: foods.source })

  const idByKey = new Map(out.map((r) => [`${r.source}:${r.sourceId}`, r.id]))
  const codes: { barcode: string; foodId: string; source: FoodSource }[] = []
  for (const f of byKey.values()) {
    const id = idByKey.get(`${f.source}:${f.sourceId}`)
    if (!id) continue
    for (const b of new Set([f.barcode, ...f.barcodeAliases].filter(Boolean) as string[])) codes.push({ barcode: b, foodId: id, source: f.source })
  }
  if (codes.length) await db.insert(foodBarcodes).values(codes).onConflictDoNothing()
  return out.map((r) => ({ id: r.id, sourceId: r.sourceId }))
}

/** A food the user may see: public and active, or their own contribution. A version of a catalogue food is its maker's alone. */
function visibleTo(userId: string): SQL {
  return or(and(eq(foods.status, 'active'), isNull(foods.copyOf)), eq(foods.createdBy, userId))!
}

export async function getFood(db: Db, userId: string, id: string): Promise<Food> {
  if (!z.uuid().safeParse(id).success) throw notFound('food')
  const [f] = await db.select().from(foods).where(and(eq(foods.id, id), visibleTo(userId))).limit(1)
  if (!f) throw notFound('food')
  return f
}

// ------------------------------------------------------------------- search --

export type SearchInput = Omit<z.infer<typeof searchFoodsInput>, 'remember'>

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

/** Catalogue categories with how many foods each holds, largest first (for browsing). Packaged products
 * stay out: Open Food Facts has thousands of categories, most with a product or two. */
export async function foodCategories(db: Db, userId: string) {
  const rows = await db
    .select({ category: foods.category, n: sql<number>`count(*)::int` })
    .from(foods)
    .where(and(visibleTo(userId), isNull(foods.duplicateOf), sql`${foods.category} is not null`, ne(foods.source, 'off')))
    .groupBy(foods.category)
    .orderBy(sql`count(*) desc`)
    .limit(40)
  return rows.filter((r) => r.n >= 2).map((r) => ({ name: r.category as string, count: r.n }))
}

// Forms nobody means unless they type them: sorted after the plain food.
// Whole words (plural and -d forms too), so "pie" never hits "pieces".
const UNUSUAL = ['dried', 'dehydrated', 'powder', 'freeze', 'frozen', 'canned', 'babyfood', 'infant', 'imitation', 'juice', 'nectar', 'sauce', 'chip', 'overripe', 'unripe', 'sweetened', 'concentrate', 'strained', 'fried', 'coated', 'breaded', 'cake', 'patty', 'patties', 'sandwich', 'salad', 'stick', 'scalloped', 'flavored', 'pie', 'soup', 'casserole', 'dip', 'melon', 'nugget', 'alaska', 'leaves', 'bits', 'crumbs', 'meatless', 'giblets', 'getrocknet', 'gedorrt', 'paniert', 'frittiert']
// Words that mark the everyday version of a food; more of them ranks higher (English and Swiss German).
// "Whole" milk or a whole egg, not whole wheat, whole grain or "from whole bird".
const STAPLE = ['raw', 'whole(?![ -](?:wheat|grain|bird))', 'plain', 'breast', 'rolled', 'ripe', 'skinless', 'boneless', 'brewed', 'roh', 'nature', 'naturell']
// a few foods have an everyday kind that is not a general word: rice is usually white, an egg a whole one
const STAPLE_FOR: Record<string, string[]> = { rice: ['white'], reis: ['poliert'], oats: ['whole grain'], haferflocken: ['whole grain'] }
// USDA files some foods under a shelf: "Fish, salmon" and "Nuts, almonds" start with the second word
const SHELF = 'fish|shellfish|crustaceans|mollusks|nuts|seeds|spices|beverages|oil'
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const permutations = (w: string[]): string[][] => (w.length < 2 ? [w] : w.flatMap((x, i) => permutations(w.toSpliced(i, 1)).map((rest) => [x, ...rest])))

/** The foods with a name of the person's own in this search, best first: found by it, and ahead of what only the catalogue calls so. */
function byOwnName(called: ReadonlyMap<string, Called>, onlySaid: boolean) {
  const all = [...called.keys()]
  const ahead = [...called].filter(([, c]) => c.said || !onlySaid)
  const ranks = [...new Set(ahead.map(([, c]) => c.rank))]
  const is = (rank: number) => inArray(foods.id, ahead.filter(([, c]) => c.rank === rank).map(([id]) => id))
  const found = all.length ? inArray(foods.id, all) : null
  return {
    found: found ? [found] : [],
    or: (words: SQL) => (found ? sql`(${found} or (${words}))` : words),
    order: ranks.length ? [sql`(case ${sql.join(ranks.map((r) => sql`when ${is(r)} then ${sql.raw(String(r))}`), sql` `)} else 0 end) desc`] : [],
  }
}

/**
 * `line`: the search is a line of a recipe or a meal, and its first food is taken. Then only a whole name of the
 * person's own goes ahead: "2 eggs" is not the food they call "egg salad". `called`: which name found a food.
 */
export async function searchFoods(db: Db, userId: string, input: SearchInput, line?: string): Promise<{ items: Food[]; hasMore: boolean; called: ReadonlyMap<string, Called> }> {
  const key = searchKey(input.q)
  const called = await namedLike(db, userId, input.q, line)
  const own = byOwnName(called, line !== undefined)
  const where: SQL[] = [visibleTo(userId), isNull(foods.duplicateOf)]
  // their own version of a food stands in for it
  const mine = await corrected(db, userId)
  if (mine.length) where.push(notInArray(foods.id, mine))
  if (input.category) where.push(sql`${foods.category} ilike ${'%' + escapeLike(input.category) + '%'}`)
  if (input.mine) where.push(eq(foods.createdBy, userId))

  // protein per kcal; rows with almost no energy (broken records, water) do not get to win
  const energyCol = sql`(${foods.nutrients} ->> 'energy')::float`
  const proteinDensity = sql`(case when ${energyCol} >= 10 then (${foods.nutrients} ->> 'protein')::float / ${energyCol} end) desc nulls last`
  let order: SQL[]
  let strict = sql`true`
  let fuzzy = ''
  if (key) {
    // connecting words never have to match ("petto di pollo", "flocons d'avoine", "milk of ...")
    const words = key.split(' ').filter((t) => t.length > 0)
    const content = words.filter((t) => !CONNECTING.has(t))
    const tokens = (content.length ? content : words).slice(0, 8)
    const like = (w: string) => {
      const one = singular(w)
      const has = sql`${foods.searchText} like ${'%' + escapeLike(one) + '%'}`
      // a short stem has to start a word: "oats" is not in "goat" or "coated"
      return one !== w && one.length < 5 ? sql`(${has} and ${foods.searchText} ~ ${'\\m' + reEscape(one)})` : has
    }
    // each word, or its English equivalent ("haferflocken" -> "oats"), must appear
    const allTokens = sql.join(
      tokens.map((t) => {
        const alts = englishFor(t).map((a) => sql.join(a.split(' ').map(like), sql` and `))
        return alts.length ? sql`(${like(t)} or ${sql.join(alts.map((a) => sql`(${a})`), sql` or `)})` : like(t)
      }),
      sql` and `,
    )
    // the same query in English, for ranking
    const en = tokens.map((t) => englishFor(t)[0] ?? t).join(' ')
    const first = englishFor(tokens[0])[0] ?? tokens[0]
    const unusual = UNUSUAL.filter((w) => !key.includes(w.slice(0, 5)))
    const staple = [...STAPLE, ...(STAPLE_FOR[tokens[0]] ?? [])].filter((w) => !key.includes(w.split('(')[0]))
    // names compared without commas, word by word: "chicken breast" is the start of "Chicken, breast, raw",
    // and "salmon" is not the start of "Salmonberries"
    const plain = sql`translate(${foods.searchText}, ',', '')`
    const startsWith = (w: string) => sql`${plain} ~ ${`^((${SHELF}) )?${w}(s|es)?\\M`}`
    // "greek yogurt" is the start of "Yogurt, Greek, plain" too
    const inAnyOrder = (w: string) => {
      const ws = w.split(' ').map(singular)
      return ws.length > 3 ? reEscape(w) : `(${permutations(ws).map((p) => p.map(reEscape).join('(s|es)? ')).join('|')})`
    }
    const anyWord = `(${[...new Set([...tokens, ...en.split(' ')])].map((w) => reEscape(singular(w))).join('|')})`
    const generic = sql`(${foods.source} = 'user' or (${foods.source} <> 'off' and ${foods.brand} is null))`
    const translated = en === key ? sql`` : sql`when ${startsWith(inAnyOrder(en))} then 4`
    strict = own.or(allTokens)
    fuzzy = key
    order = [
      // lifters ask "which of these gives me the most protein for the calories?"
      ...(input.sort === 'protein' ? [proteinDensity] : []),
      // what this person calls it, before all that the catalogue does; two with the same name follow the rules below
      ...own.order,
      // what this person actually eats beats any catalogue guess
      sql`coalesce(eaten.n, 0) desc`,
      // the plain food first: "chicken breast" means the meat, not fried coated breast or a salad, unless asked for
      ...(unusual.length ? [sql`(case when ${foods.searchText} ~ ${'\\m(' + unusual.join('|') + ')(s|es|d|ed)?\\M'} then 1 else 0 end) asc`] : []),
      // A food of its own before the packaged products named like it, and a name that starts with what was
      // typed first; what was typed beats its translation: "Haferflocken" lists the record of that name
      // before "Oats". A search with a brand in it finds only products.
      sql`(case when ${generic} then (case when ${startsWith(inAnyOrder(key))} then 5 ${translated} when ${startsWith(anyWord)} then 3 else 1 end)
        when ${startsWith(inAnyOrder(key))} then 2 ${en === key ? sql`` : sql`when ${startsWith(inAnyOrder(en))} then 1`} else 0 end) desc`,
      // "milk whole" should list milk before "yogurt, whole milk": the name starts with the first word
      // (with one word the line above has said it)
      ...(tokens.length > 1 || first !== tokens[0] ? [sql`(case when ${startsWith(`(${[...new Set([tokens[0], first])].map((w) => reEscape(singular(w))).join('|')})`)} then 1 else 0 end) desc`] : []),
      // the everyday form: "chicken" means a raw breast, "oats" rolled, "banana" ripe, not overripe
      ...(staple.length ? [sql`(case when ${generic} then regexp_count(${foods.searchText}, ${'\\m(' + staple.join('|') + ')\\M'}) else 0 end) desc`] : []),
      // of many products with the same words, the ones people scan (in steps, so a few scans decide nothing)
      sql`floor(ln(1 + ${foods.popularity})) desc`,
      (en === key ? sql`word_similarity(${key}, ${foods.searchText}) desc` : sql`greatest(word_similarity(${key}, ${foods.searchText}), word_similarity(${en}, ${foods.searchText})) desc`),
      sql`length(${foods.searchText}) asc`,
      desc(foods.completeness),
    ]
  } else {
    // a script the catalogue's names are not kept in: their own names can be
    where.push(...own.found)
    order = [...own.order, ...(input.sort === 'protein' ? [proteinDensity] : []), desc(foods.completeness), sql`${foods.name}`]
  }
  if (!key) {
    const rows = await db
      .select()
      .from(foods)
      .where(and(...where))
      .orderBy(...order)
      .limit(input.pageSize + 1)
      .offset((input.page - 1) * input.pageSize)
    return { items: rows.slice(0, input.pageSize), hasMore: rows.length > input.pageSize, called }
  }
  // The same food from several sources ("Broccoli, raw" x3) shows once: a person's own version of it, else the best-ranked copy.
  // Done in SQL so page 2 continues where page 1 stopped instead of repeating hidden copies.
  // Only ids are ranked; the page's foods are read by id after, so a word thousands of foods share
  // doesn't drag their nutrients through two sorts. A final tiebreak keeps equally good results in
  // the same order on every page.
  // What was eaten in the last 120 days ranks first; a day more or less, wherever the person is, changes nothing.
  const eatenSince = addDays(clientToday(null), -120)
  const take = input.pageSize + 1
  const skip = (input.page - 1) * input.pageSize
  const page = async (tx: Db, match: SQL, by: SQL[]) => {
    const rows = await tx.execute<{ id: string }>(sql`
      with eaten as materialized (
        select food_id, count(*) as n from nutrition.diary_entries
        where user_id = ${userId} and date > ${eatenSince} and food_id is not null group by food_id),
      ranked as (
        select ${foods.id} as id, ${foods.copyOf} is null as given, coalesce('=' || ${foods.sameAs}, ${foods.searchText}) as same,
          row_number() over (order by ${sql.join([...by, sql`${foods.id}`], sql`, `)}) as pos
        from ${foods} left join eaten on eaten.food_id = ${foods.id}
        where ${and(...where, match)}),
      copies as (select id, pos, row_number() over (partition by same order by given, pos) as copy from ranked)
      select id from copies where copy = 1 order by pos limit ${take} offset ${skip}`)
    return ((rows as unknown as { rows?: { id: string }[] }).rows ?? (rows as unknown as { id: string }[])).map((r) => r.id)
  }
  // Foods with every word come first. Only when they don't fill the page is it read again with
  // the misspelt matches after them ("protien" finds "protein"): that search is the slow one.
  let ids = await page(db, strict, order)
  if (ids.length < take)
    ids = await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as Db
      // the operator, unlike word_similarity() >= x, can use the trigram index
      await tx.execute(sql`set local pg_trgm.word_similarity_threshold = 0.45`)
      return page(tx, sql`(${strict} or ${foods.searchText} %> ${fuzzy})`, [sql`(case when ${strict} then 1 else 0 end) desc`, ...order])
    })
  if (!ids.length) return { items: [], hasMore: false, called }
  const byId = new Map((await db.select().from(foods).where(inArray(foods.id, ids))).map((f) => [f.id, f]))
  const items = ids.flatMap((id) => byId.get(id) ?? [])
  return { items: items.slice(0, input.pageSize), hasMore: ids.length > input.pageSize, called }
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
  const rows = await db.select({ q: recentSearches.query }).from(recentSearches).where(eq(recentSearches.userId, userId)).orderBy(desc(recentSearches.createdAt)).limit(15)
  return rows.map((r) => r.q)
}

/** Explicit search of a live provider (never per keystroke). Results are stored locally so they get stable ids. */
export async function searchExternal(db: Db, userId: string, providerId: string, q: string, opts: { countryTag?: string } = {}): Promise<Food[]> {
  const p = searchProvider(providerId)
  if (!p?.search) throw new HttpError(400, 'provider_unavailable', 'This provider is not enabled on this server')
  if (q.trim().length < 2) return []
  let found: NormalizedFood[]
  try {
    found = await p.search(q.trim(), { pageSize: 20, countryTag: opts.countryTag })
  } catch (e) {
    throw providerHttpError(e)
  }
  if (found.length === 0) return []
  const ids = await upsertFoods(db, found)
  const mine = new Set(await corrected(db, userId))
  const rows = (await db.select().from(foods).where(and(inArray(foods.id, ids.map((i) => i.id)), visibleTo(userId)))).filter((f) => !mine.has(f.id))
  const order = new Map(ids.map((r, i) => [r.id, i]))
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
}

function providerHttpError(e: unknown): HttpError {
  if (e instanceof ProviderError) {
    const status = e.kind === 'rate_limited' ? 429 : e.kind === 'not_configured' ? 400 : e.kind === 'timeout' ? 504 : 502
    return new HttpError(status, `provider_${e.kind}`, e.message)
  }
  return new HttpError(502, 'provider_error', (e as Error).message)
}

// ------------------------------------------------------------------ barcode --

export type BarcodeResult =
  | { status: 'found'; origin: 'local' | 'provider'; provider?: string; food: Food }
  | { status: 'not_found'; barcode: string; providerErrors: string[]; busy?: true }
  | { status: 'invalid' }

const negativeCache = new Map<string, number>()
const inflight = new Map<string, Promise<BarcodeResult>>()
const NEGATIVE_TTL = 10 * 60_000

export function clearBarcodeCaches() {
  negativeCache.clear()
  inflight.clear()
}

/** The food a person has or the catalogue knows for a barcode, without going online. */
export async function localBarcode(db: Db, userId: string, keys: string[]): Promise<Food | null> {
  const rows = await db
    .select({ food: foods })
    .from(foodBarcodes)
    .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
    .where(and(inArray(foodBarcodes.barcode, keys), visibleTo(userId)))
    // your own product first (a copy you filled in wins over the catalogue's gaps), then originals, then the most complete
    .orderBy(sql`(case when ${foods.createdBy} = ${userId} then 0 else 1 end)`, sql`(case when ${foods.duplicateOf} is null then 0 else 1 end)`, desc(foods.completeness))
    .limit(1)
  const food = rows[0]?.food
  // a version whose barcode was changed or left out still stands in for the food with this one
  if (!food || food.source === 'user') return food ?? null
  return getFood(db, userId, await standsFor(db, userId, food.id))
}

/**
 * Local catalogue first; then each configured provider once. Concurrent scans of the same
 * code share one request, and misses are remembered for ten minutes so a product that is
 * not in Open Food Facts is not re-queried on every scan.
 */
export async function lookupBarcode(db: Db, userId: string, raw: string, format?: BarcodeFormat): Promise<BarcodeResult> {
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
    let busy = false
    for (const provider of barcodeProviders()) {
      if (!provider.lookupBarcode) continue
      try {
        const found = await provider.lookupBarcode(n.canonical)
        if (!found) continue
        if (!found.barcode) found.barcode = n.canonical
        found.barcodeAliases = [...new Set([...found.barcodeAliases, ...keys])]
        await upsertFoods(db, [found])
        const stored = await localBarcode(db, userId, keys)
        if (stored) return { status: 'found', origin: 'provider', provider: provider.name, food: stored }
      } catch (e) {
        if (e instanceof ProviderError && e.kind === 'rate_limited') busy = true
        errors.push(e instanceof ProviderError ? `${e.provider}: ${e.message}` : String((e as Error).message))
      }
    }
    // only cache a clean miss; a provider error should be retried
    if (errors.length === 0) negativeCache.set(n.canonical, Date.now() + NEGATIVE_TTL)
    return { status: 'not_found', barcode: n.canonical, providerErrors: errors, ...(busy ? { busy } : {}) }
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
 * automatically; the person confirms with markDuplicate().
 */
export async function findDuplicates(db: Db, userId: string, id: string): Promise<Food[]> {
  const f = await getFood(db, userId, id)
  const out = new Map<string, Food>()
  const codes = (await db.select({ b: foodBarcodes.barcode }).from(foodBarcodes).where(eq(foodBarcodes.foodId, f.id))).map((r) => r.b)
  if (codes.length) {
    const rows = await db
      .selectDistinct({ food: foods })
      .from(foodBarcodes)
      .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
      .where(and(inArray(foodBarcodes.barcode, codes), sql`${foods.id} <> ${f.id}`, visibleTo(userId)))
    for (const r of rows) out.set(r.food.id, r.food)
  }
  const key = dedupeKey(f.name, f.brand)
  // the same key means the same words, so the longest one narrows it down with the index
  const word = key.split(' ').reduce((a, b) => (b.length > a.length ? b : a), '')
  const similar = await db
    .select()
    .from(foods)
    .where(and(sql`${foods.id} <> ${f.id}`, visibleTo(userId), sql`${foods.searchText} like ${'%' + escapeLike(word) + '%'}`, sql`similarity(${foods.searchText}, ${f.searchText}) > 0.6`))
    .limit(50)
  for (const s of similar) {
    if (dedupeKey(s.name, s.brand) !== key) continue
    const e1 = f.nutrients.energy
    const e2 = s.nutrients.energy
    if (e1 === undefined || e2 === undefined) continue
    if (Math.abs(e1 - e2) <= 0.1 * Math.max(e1, e2, 1)) out.set(s.id, s)
  }
  // the food it corrects is no other food
  if (f.copyOf) out.delete(f.copyOf)
  return [...out.values()]
}

export async function markDuplicate(db: Db, id: string, duplicateOf: string | null) {
  if (id === duplicateOf) throw new HttpError(400, 'invalid', 'A record cannot duplicate itself')
  const [r] = await db.update(foods).set({ duplicateOf, updatedAt: new Date() }).where(eq(foods.id, id)).returning()
  if (!r) throw notFound('food')
  return r
}

// ------------------------------------------------------------- contributions --

/** The portion offered first: one that can be worked out, so not "1/2 cup (125 ml)" of a food in grams. */
const firstOf = (servings: Serving[], basisUnit: string, density: number | null | undefined) => servings.find((s) => s.unit === basisUnit || density)?.id ?? null

export async function contributeFood(db: Db, user: User, input: z.infer<typeof contributionSchema>): Promise<Food> {
  const original = input.copyOf ? await getFood(db, user.id, input.copyOf) : null
  if (original?.source === 'user') throw new HttpError(400, 'own_food', 'This food is your own already')
  if (original) {
    // sent again because the answer was lost, or from a page that did not know: there is one version, and this is it
    const mine = await standsFor(db, user.id, original.id)
    if (mine !== original.id) return updateContribution(db, user, mine, input)
  }
  let bc = null
  if (input.barcode) {
    bc = normalizeBarcode(input.barcode)
    if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
    const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
    // a copy may keep the barcode of the food it copies; your own product with it stays one of a kind
    if (existing && !(original && existing.createdBy !== user.id))
      throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  }
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const quality = energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : []
  const servings = portionsOf(input.servings, original?.servings)
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const [row] = await tx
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
        density: input.density ?? original?.density ?? null,
        servings,
        defaultServingId: firstOf(servings, input.basisUnit, input.density ?? original?.density),
        packageQuantity: input.packageQuantity ?? null,
        packageUnit: input.packageQuantity ? input.basisUnit : null,
        ingredientsText: input.ingredientsText ?? original?.ingredientsText ?? null,
        license: LICENSES.user.id,
        attribution: LICENSES.user.attribution,
        completeness: completeness(nutrients),
        qualityFlags: quality,
        createdBy: user.id,
        copyOf: original?.id ?? null,
        ...(original ? foundLike(original, input) : { searchText: searchKey(input.name, input.brand) }),
      })
      .returning()
    if (bc) await tx.insert(foodBarcodes).values(allBarcodeKeys(bc).map((b) => ({ barcode: b, foodId: row.id, source: 'user' as const }))).onConflictDoNothing()
    if (original) {
      await moveFood(tx, user.id, original.id, row.id)
      await mealsWith(tx, user.id, row)
    }
    return row
  })
}

async function ownFood(db: Db, user: User, id: string) {
  const [f] = await db.select().from(foods).where(and(eq(foods.id, id), eq(foods.source, 'user'))).limit(1)
  if (!f || f.createdBy !== user.id) throw new HttpError(404, 'not_found', 'No food of yours with this id')
  return f
}

/** A barcode as it is stored, when no food has it but these. */
async function freeBarcode(db: Db, user: User, barcode: string | null | undefined, but: (string | null)[]) {
  if (!barcode) return null
  const bc = normalizeBarcode(barcode)
  if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
  const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
  if (existing && !but.includes(existing.id)) throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  return bc
}

/** Change a product you added. */
export async function updateContribution(db: Db, user: User, id: string, input: z.infer<typeof contributionSchema>): Promise<Food> {
  const before = await ownFood(db, user, id)
  const bc = await freeBarcode(db, user, input.barcode, [id, before.copyOf])
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const servings = portionsOf(input.servings, before.servings)
  const original = before.copyOf ? await getFood(db, user.id, before.copyOf) : null
  const [row] = await db
    .update(foods)
    .set({
      name: input.name,
      brand: input.brand ?? null,
      category: input.category ?? null,
      barcode: bc?.canonical ?? null,
      basisUnit: input.basisUnit,
      nutrients,
      density: input.density ?? before.density,
      servings,
      defaultServingId: firstOf(servings, input.basisUnit, input.density ?? before.density),
      packageQuantity: input.packageQuantity ?? null,
      packageUnit: input.packageQuantity ? input.basisUnit : null,
      ingredientsText: input.ingredientsText ?? before.ingredientsText,
      completeness: completeness(nutrients),
      qualityFlags: energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : [],
      ...(original ? foundLike(original, input) : { searchText: searchKey(input.name, input.brand) }),
      updatedAt: new Date(),
    })
    .where(eq(foods.id, id))
    .returning()
  if (row.copyOf) await mealsWith(db, user.id, row)
  await db.delete(foodBarcodes).where(eq(foodBarcodes.foodId, id))
  if (bc) await db.insert(foodBarcodes).values(allBarcodeKeys(bc).map((b) => ({ barcode: b, foodId: id, source: 'user' as const }))).onConflictDoNothing()
  return row
}

/** Delete a product you added; a version of a catalogue food leaves everything to that one. Diary entries and recipes keep their own copy of the values, so no day or recipe changes. */
export async function deleteContribution(db: Db, user: User, id: string) {
  const food = await ownFood(db, user, id)
  // Links to a food are plain uuids (db/schema.ts, foodCatalogue): what the foreign keys did, done here.
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    if (food.copyOf) {
      await leaveRecipes(tx, food, food.copyOf)
      await mealsWith(tx, user.id, food, food.copyOf)
      await moveFood(tx, user.id, id, food.copyOf, { recipes: false })
    }
    await tx.delete(favouriteFoods).where(eq(favouriteFoods.foodId, id))
    await tx.delete(userServings).where(eq(userServings.foodId, id))
    await tx.delete(pantryItems).where(eq(pantryItems.foodId, id))
    await tx.delete(volumeWeights).where(eq(volumeWeights.foodId, id))
    await tx.delete(foodNames).where(eq(foodNames.foodId, id))
    await tx.delete(foodNotes).where(eq(foodNotes.foodId, id))
    await tx.delete(foodPictures).where(eq(foodPictures.foodId, id))
    await tx.update(diaryEntries).set({ foodId: null }).where(eq(diaryEntries.foodId, id))
    await leaveRecipes(tx, food)
    await tx.delete(foods).where(and(eq(foods.id, id), eq(foods.source, 'user')))
  })
}

/** API shape of a catalogue record. */
export function foodDto(f: Food) {
  const { searchText: _s, sameAs: _a, popularity: _p, importRunId: _r, ...rest } = f
  return rest
}
