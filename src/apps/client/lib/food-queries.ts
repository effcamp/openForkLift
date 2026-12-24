// What the food screens ask the server, and what a change makes them ask again. Everything food
// lives on the server (nutrition's tables) and is read with TanStack Query over `trpc.food.*`
// (lib/query.ts); the writes that wait without a connection, and the units, are in
// store/useFood.ts. Most screens ask for what they show themselves:
//
//   const r = useQuery(trpc.food.recipes.list.queryOptions())
//
// Here is what more than one of them needs. A write goes out with `trpcClient.food.*` and then says
// what it changed (diaryChanged, libraryChanged, ...), so every screen that shows it follows.
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { queryClient, trpc } from './query.ts'
import { trpcClient, type AppRouterInputs } from './trpc.ts'
import { calledBy } from '@forklift/core/food-names'
import { calledLike, type Names } from './food-names.ts'
import { keptDay } from './food-days.ts'
import type {
  CheckInRow,
  CheckInState,
  DayTargets,
  Food,
  FoodUser,
  Macros,
  OwnFoodBody,
  Recipe,
  RecipeBody
} from '@forklift/contract/food/types'
import { weightsSent } from '../store/useFoodWeights.ts'

const food = trpc.food

/**
 * For what must be asked when the person does and never again by itself: a lookup that goes online
 * and counts against a limit, and what fills a form being typed in. Asked each time its screen opens.
 */
export const ONCE = {
  staleTime: Infinity,
  gcTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false
} as const
/**
 * For what a tap opens: asked each time, once, and not kept, so that a form that fills itself with the
 * same answer (ONCE) never starts from this one.
 */
export const AT_A_TAP = { staleTime: 0, gcTime: 0, retry: false } as const
/** A call that may take a while (it goes online): on its own, so that no other call waits for it. */
export const ALONE = { context: { alone: true } } as const

// Settings, portions and favourites change here and hardly ever elsewhere.
const SETTLED = 5 * 60_000

// ------------------------------------------------------------------- reading --

// A day starts from the copy on this device. That copy is always asked again (0 is "read long ago"),
// however new it is: something may have been logged since, and the app restarted.
/** One day of the diary. */
export const dayQuery = (date: string) =>
  food.diary.day.queryOptions({ date }, { initialData: () => keptDay(date)?.day, initialDataUpdatedAt: 0 })
/** The targets that hold on a day, the ones set, whether it is a training day, and every change. */
export const targetsQuery = (date: string) =>
  food.targets.get.queryOptions({ date }, { initialData: () => keptDay(date)?.info, initialDataUpdatedAt: 0 })
/** The food settings: units, meals, the check-in, the meal plan. */
export const userQuery = () => food.me.get.queryOptions(undefined, { staleTime: SETTLED, select: r => r.user })

export const useFoodUser = (): FoodUser | null => useQuery(userQuery()).data ?? null
/** The same outside a screen, before changing one setting of it. */
export const foodUser = async (): Promise<FoodUser> =>
  (await queryClient.query(food.me.get.queryOptions(undefined, { staleTime: 'static' }))).user

export const useSavedMeals = (enabled = true) =>
  useQuery(food.savedMeals.list.queryOptions(undefined, { enabled, select: r => r.items }))
/** The portions this person named ("my scoop"), for every food. */
export const useServings = (enabled = true) =>
  useQuery(food.servings.list.queryOptions(undefined, { enabled, staleTime: SETTLED, select: r => r.items }))
export const useFavourites = (enabled = true) =>
  useQuery(food.favourites.list.queryOptions(undefined, { enabled, staleTime: SETTLED, select: r => r.items }))

type Search = Omit<AppRouterInputs['food']['foods']['search'], 'page'>
type Portion = Food['last']
type Lists = { items?: Food[]; pages?: { items: Food[] }[] }
/**
 * The portion a food was just logged at, in the lists that show one: Recent, Most often, search and the pantry.
 * They are not asked again for it, which would move the rows. Returns what they said before.
 */
export function rememberPortion(id: string, last: Portion): Portion {
  let before: Portion
  const inItems = (items: Food[]) =>
    items.map(f => {
      if (f.id !== id) return f
      before ??= f.last
      return { ...f, last }
    })
  const lists = [food.foods.recent, food.foods.frequent, food.foods.search]
  for (const q of lists.flatMap(l => queryClient.getQueryCache().findAll(l.pathFilter()))) {
    const d = q.state.data as Lists | undefined
    if (!d?.items && !d?.pages) continue
    const { isInvalidated, dataUpdatedAt: updatedAt } = q.state
    const next: Lists = d.pages
      ? { ...d, pages: d.pages.map(p => ({ ...p, items: inItems(p.items) })) }
      : { ...d, items: inItems(d.items ?? []) }
    queryClient.setQueryData(q.queryKey, next, { updatedAt })
    // as old as it was: still asked again when it is next shown
    if (isInvalidated) q.invalidate()
  }
  queryClient.setQueryData(food.pantry.list.queryKey(), r => {
    before ??= r?.items.find(i => i.food?.id === id)?.food?.last
    return r && { items: r.items.map(i => (i.food?.id === id ? { ...i, food: { ...i.food, last: last ?? null } } : i)) }
  })
  return before
}

/**
 * The catalogue a page at a time. A search with `remember` files its words, so it is not asked again
 * by itself; the words before stay on screen while the next ones are looked for.
 */
export function useFoodPages(input: Search, opts: { enabled?: boolean } = {}) {
  const q = useInfiniteQuery({
    ...opts,
    queryKey: [...food.foods.search.pathKey(), { input, type: 'pages' }],
    queryFn: ({ pageParam, signal }) => trpcClient.food.foods.search.query({ ...input, page: pageParam }, { signal }),
    initialPageParam: 1,
    getNextPageParam: last => (last.hasMore ? last.page + 1 : null),
    placeholderData: input.q ? keepPreviousData : undefined,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  // a food that moved between two pages meanwhile is shown once
  const items = q.data && [...new Map(q.data.pages.flatMap(p => p.items).map(f => [f.id, f])).values()]
  return { ...q, items }
}

// ------------------------------------------------------------ what to ask again --

/** Asked again when it is next on screen, not under the person's finger. */
const later = (...parts: { queryKey?: readonly unknown[] }[]) => {
  for (const p of parts) void queryClient.invalidateQueries({ ...p, refetchType: 'none' })
}
/** What is on screen is asked again now, the rest when it is next shown. */
const now = (...parts: { queryKey?: readonly unknown[] }[]) =>
  Promise.all(parts.map(p => queryClient.invalidateQueries(p)))

/** Something was logged, changed or deleted on these days. Resolves once the days shown are up to date. */
export async function diaryChanged(...dates: string[]): Promise<void> {
  later(
    food.foods.recent.pathFilter(),
    food.foods.frequent.pathFilter(),
    food.pantry.pathFilter(),
    food.analytics.pathFilter(),
    food.diary.logged.pathFilter(),
    food.diary.shopping.pathFilter(),
    food.checkIn.pathFilter()
  )
  // Totals are the server's to work out (unknown stays unknown): the day is read again, not summed here.
  await now(food.diary.gaps.pathFilter(), ...[...new Set(dates)].map(date => food.diary.day.queryFilter({ date })))
}
/** A meal with nothing in it was explained: another day may count now. */
export async function gapsChanged(): Promise<void> {
  later(food.checkIn.pathFilter())
  await now(food.diary.gaps.pathFilter())
}
/** The meals of a day, or the targets' rules: every day reads differently. */
export const daysChanged = () => now(food.diary.day.pathFilter(), food.diary.gaps.pathFilter())
/** The meal plan, a meal it uses, or a saved meal in it. */
export const shoppingChanged = () => later(food.diary.shopping.pathFilter())
/** New targets, or a setting they follow. */
export async function targetsChanged(): Promise<void> {
  later(food.analytics.pathFilter())
  await now(food.targets.pathFilter(), food.checkIn.pathFilter())
}
/**
 * The answer today's check-in has. The server takes targets once a day (decideCheckIn in
 * packages/food/modules/checkin/service.ts); a day that was skipped can still take them.
 */
export const todaysAnswer = (s: CheckInState): CheckInRow | null =>
  s.last?.date === s.today && s.last.status !== 'skipped' ? s.last : null
/**
 * The check-in was answered: a screen shows that at once, also when the read after it fails.
 * What it proposes next is the server's to work out (targetsChanged).
 */
export const checkInAnswered = (date: string, row: CheckInRow) =>
  queryClient.setQueryData(
    food.checkIn.get.queryKey({ date }),
    s => s && { ...s, due: false, last: row, current: { ...s.current, ...row.applied } }
  )
/** A food or a recipe of one's own came, went or changed. */
export function libraryChanged(): void {
  later(food.favourites.pathFilter())
  // not the food or recipe open in a form: what is being typed there is the person's
  void now(
    food.foods.search.pathFilter(),
    food.foods.recent.pathFilter(),
    food.foods.frequent.pathFilter(),
    food.foods.categories.pathFilter(),
    food.foods.duplicates.pathFilter(),
    food.pantry.pathFilter(),
    food.recipes.list.pathFilter()
  )
}

// --------------------------------------------------------------------- targets --

/** The app's maps of nutrients say undefined for "not known"; such a key is simply not sent. */
export const knownOnly = (m: object) => m as Record<string, number>
/** New targets from a day on (that day's are replaced). Screens save with saveTargets (store/useFood.ts). */
export const setTargets = (effectiveFrom: string, targets: DayTargets) =>
  trpcClient.food.targets.set.mutate({ effectiveFrom, targets: knownOnly(targets) })

/** Answers the check-in; refused with `already_checked_in` once today has an answer with targets. */
export async function answerCheckIn(
  date: string,
  action: 'accept' | 'edit' | 'skip',
  targets?: Required<Macros>
): Promise<void> {
  const { checkIn } = await trpcClient.food.checkIn.decide.mutate({ date, action, ...(targets ? { targets } : {}) })
  checkInAnswered(date, checkIn)
}

// ----------------------------------------------------------- foods and recipes --

/** Your own foods and recipes: each change tells the lists (also an Undo, after the screen is gone). */
const changing = async <T>(call: Promise<T>): Promise<T> => {
  const r = await call
  libraryChanged()
  return r
}
/** A food as a list on this phone has it: enough to show it without a connection. */
export function listed(id: string): Food | undefined {
  const { recent, frequent, search } = food.foods
  const lists = [recent, frequent, search, food.favourites.list]
  for (const q of lists.flatMap(l => queryClient.getQueryCache().findAll(l.pathFilter()))) {
    const d = q.state.data as Lists | undefined
    const f = [...(d?.items ?? []), ...(d?.pages?.flatMap(p => p.items) ?? [])].find(x => x.id === id)
    if (f) return f
  }
  return queryClient.getQueryData(food.pantry.list.queryKey())?.items.find(i => i.food?.id === id)?.food ?? undefined
}
/**
 * What a search found, after the foods on this phone that go by a name of one's own in it: the server finds those too,
 * once it has the name and there is a connection. Nothing yet (undefined) stays that, unless there is one.
 * `sorted`: what the server found is in an order that was asked for, and stays in it.
 */
export function withNamed(found: Food[] | undefined, names: Names, q: string, sorted = false): Food[] | undefined {
  if (sorted && found) return found
  const here = calledLike(
    [...names].flatMap(([id, n]) =>
      calledBy(n.names, q) && !found?.some(f => f.id === id && f.called) ? (listed(id) ?? []) : []
    ),
    names,
    q
  )
  return here.length ? [...here, ...(found ?? []).filter(f => !here.some(h => h.id === f.id))] : found
}
/** A food's own page: from the list it was tapped in, and asked again. */
export const foodQuery = (id: string) =>
  food.foods.get.queryOptions(
    { id },
    {
      initialData: () => {
        const f = listed(id)
        return f && { food: f }
      },
      initialDataUpdatedAt: 0,
      select: r => r.food
    }
  )
/** A food as it is now, to open it. */
export const getFood = async (id: string): Promise<Food> =>
  (await queryClient.query(food.foods.get.queryOptions({ id }, AT_A_TAP))).food
/** Its page shows it as it was just saved. */
const saved = ({ food: f }: { food: Food }): Food => {
  queryClient.setQueryData(food.foods.get.queryKey({ id: f.id }), { food: f })
  return f
}
/** A version of one's own took a catalogue food's place, or gave it back: all that is about one is now about the other. */
const placesChanged = () =>
  void now(
    food.foods.details.pathFilter(),
    food.servings.pathFilter(),
    food.volumeWeights.pathFilter(),
    food.foodNames.pathFilter(),
    food.savedMeals.pathFilter(),
    food.diary.day.pathFilter(),
    food.recipes.get.pathFilter()
  )
export const createFood = async (body: OwnFoodBody): Promise<Food> => {
  const f = saved(await changing(trpcClient.food.foods.create.mutate(body)))
  if (body.copyOf) placesChanged()
  return f
}
export const updateFood = async (id: string, body: OwnFoodBody): Promise<Food> =>
  saved(await changing(trpcClient.food.foods.update.mutate({ ...body, id })))
/** Days it was logged on keep their own copy of its values, as with a recipe. */
export async function deleteFood({ id, copyOf }: Food): Promise<void> {
  await changing(trpcClient.food.foods.remove.mutate({ id }))
  if (copyOf) placesChanged()
}
/** Marks a food as a copy of another (it leaves search and lists), or clears that with null. */
export const markDuplicate = (id: string, duplicateOf: string | null) =>
  changing(trpcClient.food.foods.markDuplicate.mutate({ id, duplicateOf }))
/** Its amounts may be in cups of a food whose answer still waits on this phone: that goes first. */
const measured = async <T>(write: () => Promise<T>): Promise<T> => {
  await weightsSent()
  return changing(write())
}
export const createRecipe = async (body: RecipeBody): Promise<Recipe> =>
  (await measured(() => trpcClient.food.recipes.create.mutate(body))).recipe
/** A new recipe, one portion of which takes the place of `entryIds` in a meal: the server does both at once, or neither. */
export async function createRecipeInMeal(
  body: RecipeBody,
  replace: { date: string; mealSlot: string; entryIds: string[] }
): Promise<Recipe> {
  const { recipe } = await measured(() => trpcClient.food.recipes.create.mutate({ ...body, replace }))
  await diaryChanged(replace.date)
  return recipe
}
/** What a recipe page's link or a list of ingredients holds: read, not saved. */
export const readRecipe = (source: AppRouterInputs['food']['recipes']['import']) =>
  trpcClient.food.recipes.import.mutate(source, ALONE)
export const updateRecipe = async (id: string, body: RecipeBody): Promise<Recipe> =>
  (await measured(() => trpcClient.food.recipes.update.mutate({ ...body, id }))).recipe
export const deleteRecipe = (id: string) => changing(trpcClient.food.recipes.remove.mutate({ id }))

// ------------------------------------------------------- portions and favourites --

/** Names an amount of a food as a portion; the same name again replaces its size. */
export async function addServing(s: AppRouterInputs['food']['servings']['add']) {
  await weightsSent() // "my mug" in ml of a food in grams
  const { serving } = await trpcClient.food.servings.add.mutate(s)
  const key = food.servings.list.queryKey()
  if (queryClient.getQueryData(key))
    queryClient.setQueryData(key, r => r && { items: [...r.items.filter(x => x.id !== serving.id), serving] })
  else void now({ queryKey: key }) // not read yet: this one is not all of them
  return serving
}
export async function removeServing(id: string): Promise<void> {
  await trpcClient.food.servings.remove.mutate({ id })
  queryClient.setQueryData(food.servings.list.queryKey(), r => r && { items: r.items.filter(x => x.id !== id) })
}

/** Marks or unmarks a favourite; the list follows at once and goes back if the server says no. */
export async function setFavourite(f: Food, on: boolean): Promise<void> {
  const key = food.favourites.list.queryKey()
  await queryClient.cancelQueries({ queryKey: key })
  const before = queryClient.getQueryData(key)
  queryClient.setQueryData(key, r => {
    if (!r) return r
    const others = r.items.filter(x => x.id !== f.id)
    return { items: on ? [f, ...others] : others }
  })
  try {
    await trpcClient.food.favourites.set.mutate({ foodId: f.id, on })
  } catch (e) {
    queryClient.setQueryData(key, before)
    throw e
  } finally {
    if (!before) void now({ queryKey: key }) // its first read was stopped above
  }
}
/** Food next to weight (Stats, its screen). `from`: only the days since then; the verdict is the same. */
export const foodWeightQuery = (date: string, from?: string) => food.checkIn.foodWeight.queryOptions({ date, from })
/** For the card in Stats, which needs the verdict and no days. */
export const useFoodWeight = (date: string, enabled = true) =>
  useQuery({ ...foodWeightQuery(date, date), enabled }, queryClient).data
