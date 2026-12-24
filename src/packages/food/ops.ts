// Every operation the app calls, run by the gym API's tRPC procedures (src/services/api/trpc/food/router.ts).
// An input is what its schema made of it (src/services/api/trpc/food/schemas.ts).
// The contract (ops.ts beside the schemas) says what each takes and answers, and `ContractHolds`
// below holds this file to it.
import { getDb, type Db } from '@/db'
import { offCountryTag } from '@/lib/offCountry'
import { DRI_CODES } from '@/lib/nutrients/dri'
import type { NutrientCode } from '@/lib/nutrients/registry'
import { dayTargetsResolver } from '@/modules/account/dayTargets'
import { localUser } from '@/modules/account/local'
import { setTargets, targetHistory, targetsOn, updateMe, updateMeSchema } from '@/modules/account/service'
import { history, nutrientReport, nutrientSources } from '@/modules/analytics/service'
import { foodWeight } from '@/modules/checkin/foodWeight'
import { checkInState, decideCheckIn } from '@/modules/checkin/service'
import { companions } from '@/modules/diary/companions'
import {
  addEntry, copyEntries, createSavedMeal, deleteEntry, deleteSavedMeal, duplicateEntry, duplicateSavedMeal, entryDto, frequentFoods, getDay,
  lastPortions, listFavourites, listSavedMeals, loggedMeals, logMeal, logSavedMeal, recentFoods, setFavourite, updateEntry, updateSavedMeal,
} from '@/modules/diary/service'
import { answerGap, mealGapsIn } from '@/modules/diary/days'
import { shoppingList } from '@/modules/diary/shopping'
import { matchLine, splitMeal } from '@/modules/foods/match'
import { listNames, setNames } from '@/modules/foods/names'
import {
  contributeFood, deleteContribution, findDuplicates, foodCategories, foodDto, getFood, lookupBarcode, markDuplicate,
  recentSearchList, rememberSearch, searchExternal, searchFoods, updateContribution,
} from '@/modules/foods/service'
import { addPicture, foodDetails, pictureHashes as hashes, removePicture, setNote } from '@/modules/foods/details'
import { listPantry, putInPantry, takeFromPantry } from '@/modules/foods/pantry'
import { standsFor } from '@/modules/foods/version'
import { writeFood } from '@/modules/foods/write'
import { addMyServing, listMyServings, removeMyServing } from '@/modules/foods/servings'
import { listVolumeWeights, setVolumeWeight } from '@/modules/foods/volume'
import { recipeReplacingEntries } from '@/modules/recipes/fromMeal'
import { createRecipe, deleteRecipe, getOwnRecipe, importRecipeFromText, importRecipeFromUrl, listRecipes, recipeDto, updateRecipe } from '@/modules/recipes/service'
import { writeRecipe } from '@/modules/recipes/write'
import { dsldLabel, dsldSearch } from '@/modules/sources/dsld'
import { dataSources } from '@/modules/sources/list'
import { ProviderError } from '@/modules/sources/types'
import { compoundList } from '@/modules/supplements/compounds'
import {
  addToStack, createUserSupplement, deleteIntake, deleteUserSupplement, getSupplement, listIntakes, listStack, logIntake,
  removeFromStack, searchSupplements, supplementDto, updateStack, updateUserSupplement, upsertSupplements,
} from '@/modules/supplements/service'
import type { FoodOps } from '@forklift/contract/food/ops'
import { HttpError, limit, notFound } from '@/server/http'
import { onceFor } from '@/server/idempotency'
import { LIMITS } from '@/server/ratelimit'
import { publicUser, type User } from '@/server/user'
import { clientToday } from '@/server/today'

export { refusal } from '@/server/http'

/** Whose data an operation works on. */
export interface OpCtx {
  db: Db
  user: User
}

type In<K extends keyof FoodOps> = FoodOps[K]['in']

/** What is said of a food someone has their own version of goes for that one. */
const now = async <T extends { foodId?: string | null }>(db: OpCtx['db'], user: User, input: T): Promise<T> =>
  input.foodId ? { ...input, foodId: await standsFor(db, user.id, input.foodId) } : input

const fullRecipe = async ({ db, user }: OpCtx, id: string) => {
  const r = await getOwnRecipe(db, user.id, id)
  return { recipe: recipeDto(r.recipe, r.ingredients) }
}
const fullSupplement = (r: Awaited<ReturnType<typeof getSupplement>>) => ({ supplement: supplementDto(r.supplement, r.ingredients) })

/** A refusal of the NIH label database, as the answer to a search or an import of it. */
async function dsld<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    if (e instanceof ProviderError) throw new HttpError(e.kind === 'rate_limited' ? 429 : 502, `provider_${e.kind}`, e.message)
    throw e
  }
}

export const ops = {
  'me.get': async ({ user }: OpCtx) => ({ user: publicUser(user) }),
  // parsed again, by nutrition's own schema: it knows the nutrients that have a reference, and tidies a plan
  'me.update': async ({ db, user }: OpCtx, input: unknown) => ({ user: publicUser(await updateMe(db, user, updateMeSchema.parse(input))) }),

  'targets.get': async ({ db, user }: OpCtx, { date }: In<'targets.get'>) => {
    const history = await targetHistory(db, user.id)
    // the day asked about may be another than today; the plan behind training days starts on today
    const day = (await dayTargetsResolver(db, user, clientToday(date)))(targetsOn(history, date), date)
    // `current` is the target for that day (training or rest day included); `base` the one you set
    return { current: day.targets, base: targetsOn(history, date), day: { training: day.training, delta: day.delta }, history }
  },
  'targets.set': async ({ db, user }: OpCtx, input: In<'targets.set'>) => ({ target: await setTargets(db, user.id, input) }),

  // the client says which day it is where the person lives; within a day of the server's date
  'checkIn.get': async ({ db, user }: OpCtx, { date }: In<'checkIn.get'>) => checkInState(db, user, clientToday(date)),
  'checkIn.foodWeight': async ({ db, user }: OpCtx, { date, from }: In<'checkIn.foodWeight'>) => foodWeight(db, user, clientToday(date), from),
  'checkIn.decide': async ({ db, user }: OpCtx, { date, ...input }: In<'checkIn.decide'>) => ({
    checkIn: await decideCheckIn(db, user, clientToday(date), input),
  }),

  'diary.day': async ({ db, user }: OpCtx, { date }: In<'diary.day'>) => getDay(db, user, date),
  'diary.companions': async ({ db, user }: OpCtx, { date }: In<'diary.companions'>) => ({ meals: await companions(db, user.id, date) }),
  'diary.logged': async ({ db, user }: OpCtx, { from, to }: In<'diary.logged'>) => loggedMeals(db, user.id, from, to),
  'diary.gaps': async ({ db, user }: OpCtx, { from, to }: In<'diary.gaps'>) => ({ items: await mealGapsIn(db, user, from, to) }),
  'diary.answerGap': async ({ db, user }: OpCtx, input: In<'diary.answerGap'>) => {
    await answerGap(db, user.id, input)
    return { ok: true }
  },
  'diary.shopping': async ({ db, user }: OpCtx, { from, to }: In<'diary.shopping'>) => ({ from, to, items: await shoppingList(db, user, from, to) }),
  'diary.add': async ({ db, user }: OpCtx, input: In<'diary.add'>) => ({ entry: entryDto(await addEntry(db, user, input)) }),
  'diary.update': async ({ db, user }: OpCtx, { id, agoMs, ...patch }: In<'diary.update'>) => ({ entry: entryDto(await updateEntry(db, user, id, patch, agoMs)) }),
  'diary.logMeal': async ({ db, user }: OpCtx, input: In<'diary.logMeal'>) => {
    const { rows, digest } = await logMeal(db, user, input)
    return { entries: rows.map(entryDto), digest }
  },
  'diary.remove': async ({ db, user }: OpCtx, { id }: In<'diary.remove'>) => {
    return { ok: true, entry: entryDto(await deleteEntry(db, user.id, id)) }
  },
  'diary.duplicate': async ({ db, user }: OpCtx, { id, date, mealSlot }: In<'diary.duplicate'>) => ({ entry: entryDto(await duplicateEntry(db, user, id, { date, mealSlot })) }),
  'diary.copy': async ({ db, user }: OpCtx, input: In<'diary.copy'>) => ({ entries: (await copyEntries(db, user, input)).map(entryDto) }),

  'savedMeals.list': async ({ db, user }: OpCtx) => ({ items: await listSavedMeals(db, user.id) }),
  'savedMeals.create': async ({ db, user }: OpCtx, input: In<'savedMeals.create'>) => ({ meal: await createSavedMeal(db, user.id, input) }),
  'savedMeals.update': async ({ db, user }: OpCtx, { id, ...input }: In<'savedMeals.update'>) => ({ meal: await updateSavedMeal(db, user.id, id, input) }),
  'savedMeals.duplicate': async ({ db, user }: OpCtx, { id, name }: In<'savedMeals.duplicate'>) => ({ meal: await duplicateSavedMeal(db, user.id, id, name) }),
  'savedMeals.remove': async ({ db, user }: OpCtx, { id }: In<'savedMeals.remove'>) => {
    await deleteSavedMeal(db, user.id, id)
    return { ok: true }
  },
  'savedMeals.log': async ({ db, user }: OpCtx, { id, date, mealSlot }: In<'savedMeals.log'>) => ({ entries: (await logSavedMeal(db, user, id, date, mealSlot)).map(entryDto) }),

  'foods.search': async ({ db, user }: OpCtx, { remember, ...input }: In<'foods.search'>) => {
    const r = await searchFoods(db, user.id, input)
    const [last] = await Promise.all([
      lastPortions(db, user.id, r.items),
      input.q && input.page === 1 && remember ? rememberSearch(db, user.id, input.q) : null,
    ])
    return { items: r.items.map((f) => ({ ...foodDto(f), last: last.get(f.id) ?? null, called: r.called.get(f.id)?.name ?? null })), hasMore: r.hasMore, page: input.page }
  },
  'foods.recent': async ({ db, user }: OpCtx) => ({ items: await recentFoods(db, user.id) }),
  'foods.frequent': async ({ db, user }: OpCtx, { today, meal }: In<'foods.frequent'>) => ({ items: await frequentFoods(db, user.id, { today, meal }) }),
  'foods.recentSearches': async ({ db, user }: OpCtx) => ({ items: await recentSearchList(db, user.id) }),
  'foods.categories': async ({ db, user }: OpCtx) => ({ items: await foodCategories(db, user.id) }),
  'foods.get': async ({ db, user }: OpCtx, { id }: In<'foods.get'>) => ({ food: foodDto(await getFood(db, user.id, await standsFor(db, user.id, id))) }),
  'foods.create': async ({ db, user }: OpCtx, input: In<'foods.create'>) => ({ food: foodDto(await contributeFood(db, user, input)) }),
  'foods.update': async ({ db, user }: OpCtx, { id, ...input }: In<'foods.update'>) => ({ food: foodDto(await updateContribution(db, user, id, input)) }),
  'foods.remove': async ({ db, user }: OpCtx, { id }: In<'foods.remove'>) => {
    await deleteContribution(db, user, id)
    return { ok: true }
  },
  'foods.write': async ({ db, user }: OpCtx, input: In<'foods.write'>) => writeFood(db, user, input),
  'foods.duplicates': async ({ db, user }: OpCtx, { id }: In<'foods.duplicates'>) => ({ candidates: (await findDuplicates(db, user.id, id)).map(foodDto) }),
  'foods.markDuplicate': async ({ db }: OpCtx, { id, duplicateOf }: In<'foods.markDuplicate'>) => ({ food: foodDto(await markDuplicate(db, id, duplicateOf)) }),
  'foods.external': async ({ db, user }: OpCtx, { provider, q, inCountry }: In<'foods.external'>) => {
    limit('external-search', user.id, LIMITS.externalSearch)
    // the country comes from the account, never from the request (Open Food Facts only)
    const countryTag = inCountry && provider === 'off' && user.settings.offCountry ? (offCountryTag(user.settings.offCountry) ?? undefined) : undefined
    return { items: (await searchExternal(db, user.id, provider, q, { countryTag })).map(foodDto) }
  },
  // A plain catalogue search, line by line; nothing leaves the server and nothing is saved.
  'foods.describe': async ({ db, user }: OpCtx, { text }: In<'foods.describe'>) => {
    limit('describe', user.id, LIMITS.externalLookup)
    const items = []
    const names = (await listNames(db, user.id)).flatMap((f) => f.names)
    for (const line of splitMeal(text, names)) items.push({ ...(await matchLine(db, user.id, line, { plate: true })), estimate: null })
    return { items, ai: false, aiError: null }
  },
  'foods.barcode': async ({ db, user }: OpCtx, { code, format }: In<'foods.barcode'>) => {
    limit('barcode', user.id, LIMITS.externalLookup)
    const r = await lookupBarcode(db, user.id, code, format)
    if (r.status === 'found') return { status: r.status, origin: r.origin, provider: r.provider ?? null, food: foodDto(r.food) }
    if (r.status === 'not_found') return { status: r.status, barcode: r.barcode, providerErrors: r.providerErrors, ...(r.busy ? { busy: r.busy } : {}) }
    return { status: r.status }
  },
  'foods.details': async ({ db, user }: OpCtx, { id }: In<'foods.details'>) => foodDetails(db, user.id, id),
  'foods.note': async ({ db, user }: OpCtx, input: In<'foods.note'>) => setNote(db, user.id, await now(db, user, input)),
  'foods.addPicture': async ({ db, user }: OpCtx, input: In<'foods.addPicture'>) => addPicture(db, user.id, await now(db, user, input)),
  'foods.removePicture': async ({ db, user }: OpCtx, input: In<'foods.removePicture'>) => removePicture(db, user.id, await now(db, user, input)),
  'foods.sources': async () => dataSources(),

  'favourites.list': async ({ db, user }: OpCtx) => ({ items: await listFavourites(db, user.id) }),
  'favourites.set': async ({ db, user }: OpCtx, { foodId, on }: In<'favourites.set'>) => {
    await setFavourite(db, user.id, await standsFor(db, user.id, foodId), on)
    return { favourite: on }
  },
  'pantry.list': async ({ db, user }: OpCtx) => ({ items: await listPantry(db, user.id) }),
  'pantry.put': async ({ db, user }: OpCtx, input: In<'pantry.put'>) => {
    if (input.barcode) limit('barcode', user.id, LIMITS.externalLookup)
    return putInPantry(db, user.id, await now(db, user, input))
  },
  'pantry.take': async ({ db, user }: OpCtx, input: In<'pantry.take'>) => {
    await takeFromPantry(db, user.id, await now(db, user, input))
    return { ok: true }
  },
  'servings.list': async ({ db, user }: OpCtx) => ({ items: await listMyServings(db, user.id) }),
  'servings.add': async ({ db, user }: OpCtx, input: In<'servings.add'>) => ({ serving: await addMyServing(db, user.id, await now(db, user, input)) }),
  'servings.remove': async ({ db, user }: OpCtx, { id }: In<'servings.remove'>) => {
    await removeMyServing(db, user.id, id)
    return { ok: true }
  },
  'volumeWeights.list': async ({ db, user }: OpCtx) => ({ items: await listVolumeWeights(db, user.id) }),
  'volumeWeights.set': async ({ db, user }: OpCtx, input: In<'volumeWeights.set'>) => ({ density: await setVolumeWeight(db, user.id, await now(db, user, input)) }),

  'foodNames.list': async ({ db, user }: OpCtx) => ({ items: await listNames(db, user.id) }),
  'foodNames.set': async ({ db, user }: OpCtx, input: In<'foodNames.set'>) => ({ names: await setNames(db, user.id, await now(db, user, input)) }),

  'recipes.list': async ({ db, user }: OpCtx) => ({ items: await listRecipes(db, user.id) }),
  'recipes.get': async (c: OpCtx, { id }: In<'recipes.get'>) => fullRecipe(c, id),
  'recipes.create': async (c: OpCtx, input: In<'recipes.create'>) => {
    // made from a meal: the recipe can take the place of the foods it was made of (#53)
    const r = input.replace ? (await recipeReplacingEntries(c.db, c.user, input, input.replace)).recipe : await createRecipe(c.db, c.user.id, input)
    return fullRecipe(c, r.id)
  },
  'recipes.update': async (c: OpCtx, { id, ...input }: In<'recipes.update'>) => {
    await updateRecipe(c.db, c.user.id, id, input)
    return fullRecipe(c, id)
  },
  'recipes.write': async ({ db, user }: OpCtx, input: In<'recipes.write'>) => writeRecipe(db, user.id, input),
  'recipes.remove': async ({ db, user }: OpCtx, { id }: In<'recipes.remove'>) => {
    await deleteRecipe(db, user.id, id)
    return { ok: true }
  },
  'recipes.import': async ({ db, user }: OpCtx, input: In<'recipes.import'>) => {
    limit('recipe-import', user.id, LIMITS.externalSearch)
    return 'url' in input ? importRecipeFromUrl(db, user.id, input.url) : importRecipeFromText(db, user.id, input.text)
  },

  'analytics.nutrients': async ({ db, user }: OpCtx, { from, to }: In<'analytics.nutrients'>) => nutrientReport(db, user, from, to),
  'analytics.sources': async ({ db, user }: OpCtx, { nutrient, per, date }: In<'analytics.sources'>) => {
    if (!DRI_CODES.includes(nutrient as NutrientCode)) throw new HttpError(400, 'invalid_query', 'Unknown nutrient')
    return nutrientSources(db, user, nutrient as never, per, date)
  },
  'analytics.history': async ({ db, user }: OpCtx, { from, to }: In<'analytics.history'>) => history(db, user, from, to),

  'supplements.search': async ({ db, user }: OpCtx, input: In<'supplements.search'>) => searchSupplements(db, user.id, input),
  'supplements.get': async ({ db, user }: OpCtx, { id }: In<'supplements.get'>) => fullSupplement(await getSupplement(db, user.id, id)),
  'supplements.create': async ({ db, user }: OpCtx, input: In<'supplements.create'>) => fullSupplement(await createUserSupplement(db, user, input)),
  'supplements.update': async ({ db, user }: OpCtx, { id, correctTaken, ...input }: In<'supplements.update'>) => fullSupplement(await updateUserSupplement(db, user, id, input, correctTaken)),
  'supplements.remove': async ({ db, user }: OpCtx, { id }: In<'supplements.remove'>) => {
    await deleteUserSupplement(db, user, id)
    return { ok: true }
  },
  'supplements.compounds': async () => ({ items: compoundList() }),
  'supplements.searchDsld': async ({ user }: OpCtx, { q }: In<'supplements.searchDsld'>) => {
    limit('dsld-search', user.id, LIMITS.externalSearch)
    return { items: await dsld(() => dsldSearch(q, 15)) }
  },
  // Into the shared catalogue (public-domain data).
  'supplements.importDsld': async ({ db, user }: OpCtx, { labelId }: In<'supplements.importDsld'>) => {
    limit('dsld-import', user.id, LIMITS.externalLookup)
    const label = await dsld(() => dsldLabel(labelId))
    if (!label) throw notFound('label')
    const [id] = await upsertSupplements(db, [label])
    return fullSupplement(await getSupplement(db, user.id, id))
  },

  'stack.list': async ({ db, user }: OpCtx, { date }: In<'stack.list'>) => ({ items: await listStack(db, user, date) }),
  'stack.add': async ({ db, user }: OpCtx, input: In<'stack.add'>) => ({ item: await addToStack(db, user, input) }),
  'stack.update': async ({ db, user }: OpCtx, { id, ...change }: In<'stack.update'>) => ({ item: await updateStack(db, user, id, change) }),
  'stack.remove': async ({ db, user }: OpCtx, { id }: In<'stack.remove'>) => {
    await removeFromStack(db, user, id)
    return { ok: true }
  },
  'intakes.list': async ({ db, user }: OpCtx, { from, to }: In<'intakes.list'>) => ({ items: await listIntakes(db, user, from, to) }),
  'intakes.take': async ({ db, user }: OpCtx, input: In<'intakes.take'>) => {
    const { userId: _u, ...intake } = await logIntake(db, user, input)
    return { intake }
  },
  'intakes.remove': async ({ db, user }: OpCtx, { id }: In<'intakes.remove'>) => {
    await deleteIntake(db, user, id)
    return { ok: true }
  },
}

// ---------------------------------------------------------- held to the contract --

/** A value as JSON carries it: a Date is a string. */
type Wire<T> = T extends Date ? string : T extends (infer E)[] ? Wire<E>[] : T extends object ? { [K in keyof T]: Wire<T[K]> } : T
type Impl = typeof ops
/** The operations whose input or answer does not fit the contract. */
type Misfits = {
  [K in keyof FoodOps]: K extends keyof Impl
    ? Impl[K] extends (c: OpCtx, input: never) => Promise<infer Out>
      ? [Wire<Out>] extends [FoodOps[K]['out']]
        ? Impl[K] extends (c: OpCtx, input: FoodOps[K]['in']) => unknown
          ? never
          : K
        : K
      : K
    : K
}[keyof FoodOps]
type None<T extends never> = T
/** Does not compile unless every operation is here and fits. */
export type ContractHolds = None<Misfits>

// --------------------------------------------------------------- the host's call --

// The writes an outbox may send twice, and what each one's keys are filed under. The names are the
// REST routes these once were: keys already stored, and waiting on a phone, go by them.
const SCOPE: Partial<Record<keyof FoodOps, (input: { id?: string }) => string>> = {
  'diary.add': () => 'POST /api/v1/diary/entries',
  // never a route: only a token logs a whole meal (src/services/api/trpc/token-food.ts)
  'diary.logMeal': () => 'diary.logMeal',
  'diary.duplicate': (i) => `POST /api/v1/diary/entries/${i.id}/duplicate`,
  'diary.copy': () => 'POST /api/v1/diary/copy',
  'intakes.take': () => 'POST /api/v1/intakes',
  'savedMeals.create': () => 'POST /api/v1/saved-meals',
  'savedMeals.duplicate': (i) => `savedMeals.duplicate/${i.id}`,
  'savedMeals.log': (i) => `POST /api/v1/saved-meals/${i.id}/log`,
  'recipes.create': () => 'POST /api/v1/recipes',
  // never routes either: only a token's
  'recipes.write': () => 'recipes.write',
  'foods.write': () => 'foods.write',
}

/** Runs one operation, once per key when the input has one. */
export async function runOp(ctx: OpCtx, name: keyof FoodOps, input?: { id?: string; key?: string }): Promise<unknown> {
  const run = () => (ops[name] as (c: OpCtx, input: unknown) => Promise<unknown>)(ctx, input)
  const scope = SCOPE[name]
  if (!scope || !input?.key) return run()
  return (await onceFor(ctx.db, ctx.user.id, scope(input), input.key, async () => ({ status: 201, data: await run() }))).data
}

/** Runs one operation as the one local user. The gym API has signed the owner in, and checked the input. */
export async function callFood(name: keyof FoodOps, input?: { id?: string; key?: string }): Promise<unknown> {
  const db = await getDb()
  return runOp({ db, user: await localUser(db) }, name, input)
}

/** The files the foods' pictures are, for the media store, which would clean up what nothing names. */
export const pictureHashes = async (): Promise<string[]> => hashes(await getDb())
