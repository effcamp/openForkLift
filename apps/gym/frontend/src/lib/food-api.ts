// The food diary's calls to nutrition's handlers, which the one API serves at /api/nutrition/v1
// behind the gym's own sign-in (apps/gym/api/nutrition.js). Same transport as everything else
// (lib/api.js): the browser's session cookie, or the phone's device token.
import { api } from './api.js'
import { t } from './i18n-core.js'
import type {
  BarcodeLookup,
  Companion,
  SavedMeal,
  CheckInRow,
  CheckInState,
  DayTargets,
  DescribedLine,
  DiaryDay,
  DiaryEntry,
  EntryPatch,
  ExternalProvider,
  Food,
  FoodSettings,
  FoodUser,
  Macros,
  MyServing,
  NewEntry,
  TargetsInfo
} from '../types/food.ts'

export const FOOD_API = '/api/nutrition/v1'

type Fetch = (
  path: string,
  opts?: { method?: string; body?: string; headers?: Record<string, string> }
) => Promise<unknown>
let call: Fetch = api as Fetch
/** Tests hand in their own transport. */
export function _setTransport(fn: Fetch | null): void {
  call = fn ?? (api as Fetch)
}

/**
 * An error a person can read. Nutrition answers `{ error: { code, message } }`, which lib/api.js
 * reads as a plain string and so turns into "[object Object]"; its message is English and meant
 * for developers, so the app says what happened in its own words.
 */
export function foodError(e: unknown): Error & { status?: number; code?: string } {
  const err = (e && typeof e === 'object' ? e : {}) as {
    status?: number
    code?: string
    message?: string
    data?: { error?: unknown }
  }
  const inner =
    err.data && typeof err.data.error === 'object' && err.data.error ? (err.data.error as { code?: string }) : null
  const code = inner?.code ?? err.code
  let message: string
  if (err.status === 401) message = t('Sign in again to see your food.')
  else if (err.status === 503) message = t('The food diary is not available on this server yet.')
  else if (err.status === 404) message = t('That is not there any more.')
  else if (err.status && err.status < 500 && inner)
    message = t('The server did not take that. Check the amount and try again.')
  else if (err.code === 'not-paired' || err.code === 'timeout' || !err.status)
    message = err.message && err.code ? err.message : t('Could not reach the server. Check your connection.')
  else message = t('Something went wrong. Try again.')
  return Object.assign(new Error(message), { status: err.status, code })
}

/** A call to nutrition's handlers, its errors in words a person can read (foodError). */
export async function req<T>(
  path: string,
  opts?: { method?: string; body?: unknown; headers?: Record<string, string> }
): Promise<T> {
  const init = opts
    ? {
        method: opts.method,
        headers: opts.headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
      }
    : undefined
  try {
    return (await call(FOOD_API + path, init)) as T
  } catch (e) {
    throw foodError(e)
  }
}

const enc = encodeURIComponent

export const getDay = (date: string) => req<DiaryDay>(`/diary/${enc(date)}`)

/** The targets that hold on a day (training or rest day included), or null when none are set. */
export async function getTargets(date: string): Promise<DayTargets | null> {
  return (await getTargetsInfo(date)).current ?? null
}

/** The day's targets, the ones set, whether it is a training day, and every change. */
export async function getTargetsInfo(date: string): Promise<TargetsInfo> {
  const r = await req<Partial<TargetsInfo>>(`/me/targets?date=${enc(date)}`)
  return {
    current: r.current ?? null,
    base: r.base ?? r.current ?? null,
    day: r.day ?? { training: null, delta: 0 },
    history: r.history ?? []
  }
}

/** New targets from a day on (that day's row is replaced). */
export async function putTargets(effectiveFrom: string, targets: DayTargets): Promise<void> {
  await req('/me/targets', { method: 'PUT', body: { effectiveFrom, targets } })
}

/** Nutrition's user: the settings the targets and the check-in keep. */
export async function getMe(): Promise<FoodUser> {
  return (await req<{ user: FoodUser }>('/me')).user
}

/** Changes some settings; each key given replaces that setting whole. */
export async function patchSettings(
  settings: Partial<{ [K in keyof FoodSettings]: FoodSettings[K] | null }>
): Promise<FoodUser> {
  return (await req<{ user: FoodUser }>('/me', { method: 'PATCH', body: { settings } })).user
}

/** Changes kcal or kJ, metric or imperial, and settings, in one go. */
export async function patchMe(body: {
  energyUnit?: 'kcal' | 'kj'
  unitSystem?: 'metric' | 'imperial'
  settings?: Partial<FoodSettings>
}): Promise<FoodUser> {
  return (await req<{ user: FoodUser }>('/me', { method: 'PATCH', body })).user
}

/** Where the food export is downloaded from: everything as JSON, or one CSV (the diary, supplements taken). */
export const exportPath = (kind: 'json' | 'diary' | 'intakes'): string =>
  FOOD_API + (kind === 'json' ? '/me/export' : `/me/export?format=csv&kind=${kind}`)

export const getCheckIn = (date: string) => req<CheckInState>(`/checkin?date=${enc(date)}`)

/** Accept, edit or skip this week's proposal. */
export async function decideCheckIn(
  date: string,
  action: 'accept' | 'edit' | 'skip',
  targets?: Required<Macros>
): Promise<CheckInRow> {
  return (
    await req<{ checkIn: CheckInRow }>('/checkin', {
      method: 'POST',
      body: { action, date, ...(targets ? { targets } : {}) }
    })
  ).checkIn
}

/** The catalogue's search. `byProtein` puts the most protein per kcal first, among the foods that match. */
export async function searchFoods(
  q: string,
  page = 1,
  byProtein = false
): Promise<{ items: Food[]; hasMore: boolean }> {
  const r = await req<{ items: Food[]; hasMore: boolean }>(
    `/foods?q=${enc(q)}&page=${page}&pageSize=20&remember=1${byProtein ? '&sort=protein' : ''}`
  )
  return { items: r.items ?? [], hasMore: !!r.hasMore }
}

export async function recentFoods(): Promise<Food[]> {
  return (await req<{ items: Food[] }>('/foods/recent')).items ?? []
}

/** What is logged most often, counted up to `today`; with a meal, in that meal. */
export async function frequentFoods(today: string, meal?: string | null): Promise<Food[]> {
  return (
    (await req<{ items: Food[] }>(`/foods/frequent?today=${enc(today)}${meal ? `&meal=${enc(meal)}` : ''}`)).items ?? []
  )
}

/** The words searched lately, newest first. */
export async function recentSearches(): Promise<string[]> {
  return (await req<{ items: string[] }>('/foods/recent-searches')).items ?? []
}

export async function favourites(): Promise<Food[]> {
  return (await req<{ items: Food[] }>('/favourites')).items ?? []
}

export async function setFavourite(foodId: string, on: boolean): Promise<void> {
  await req(`/favourites/${enc(foodId)}`, { method: on ? 'PUT' : 'DELETE' })
}

/** Searches Open Food Facts or USDA on request (a button, never per keystroke). */
export async function externalSearch(provider: ExternalProvider, q: string): Promise<Food[]> {
  return (await req<{ items: Food[] }>('/foods/external-search', { method: 'POST', body: { provider, q } })).items ?? []
}

/** The online sources this server has turned on. */
export async function liveProviders(): Promise<ExternalProvider[]> {
  const r = await req<{ sources?: { id: string; live: boolean }[] }>('/sources')
  return (r.sources ?? []).filter(s => s.live && (s.id === 'off' || s.id === 'usda')).map(s => s.id as ExternalProvider)
}

/** "2 eggs, a banana and 200 g skyr": each part matched to a food, nothing logged yet. */
export async function describeMeal(text: string): Promise<DescribedLine[]> {
  return (await req<{ items: DescribedLine[] }>('/foods/describe', { method: 'POST', body: { text } })).items ?? []
}

/** This person's own portions, for every food. */
export async function myServings(): Promise<MyServing[]> {
  return (await req<{ items: MyServing[] }>('/me/servings')).items ?? []
}

/** Names an amount of a food as a portion ("my scoop", 32 g); the same name again replaces its size. */
export async function addMyServing(s: {
  foodId: string
  label: string
  quantity: number
  unit: 'g' | 'ml'
}): Promise<MyServing> {
  return (await req<{ serving: MyServing }>('/me/servings', { method: 'POST', body: s })).serving
}

export async function removeMyServing(id: string): Promise<void> {
  await req(`/me/servings/${enc(id)}`, { method: 'DELETE' })
}

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

/** Logs a food. The Idempotency-Key makes a retry of the same tap log it once (nutrition's server/idempotency.ts). */
export async function addEntry(e: NewEntry, key: string = newKey()): Promise<DiaryEntry> {
  return (
    await req<{ entry: DiaryEntry }>('/diary/entries', { method: 'POST', body: e, headers: { 'Idempotency-Key': key } })
  ).entry
}

/** The body that logs an entry again as it was (undo after a delete): same food, amount, meal and day. */
export function againOf(e: DiaryEntry): NewEntry {
  const s = e.snapshot
  const base: NewEntry = { date: e.date, mealSlot: e.mealSlot, amount: e.amount, unit: e.unit, sourceKind: 'copy' }
  if (e.recipeId) return { ...base, recipeId: e.recipeId }
  if (e.foodId) return { ...base, foodId: e.foodId }
  return {
    ...base,
    snapshot: {
      name: e.name,
      brand: e.brand,
      source: s.source,
      basisUnit: s.basisUnit,
      nutrients: s.nutrients,
      servings: s.servings ?? [],
      defaultServingId: s.defaultServingId ?? null,
      license: s.license ?? null,
      attribution: s.attribution ?? null
    }
  }
}

export async function updateEntry(id: string, patch: EntryPatch): Promise<DiaryEntry> {
  return (await req<{ entry: DiaryEntry }>(`/diary/entries/${enc(id)}`, { method: 'PATCH', body: patch })).entry
}

export async function deleteEntry(id: string): Promise<void> {
  await req(`/diary/entries/${enc(id)}`, { method: 'DELETE' })
}

/** The same entry again, next to it (same food, amount, meal and day). */
export async function duplicateEntry(id: string, key: string = newKey()): Promise<DiaryEntry> {
  return (
    await req<{ entry: DiaryEntry }>(`/diary/entries/${enc(id)}/duplicate`, {
      method: 'POST',
      body: {},
      headers: { 'Idempotency-Key': key }
    })
  ).entry
}

/**
 * Copies a day's entries into another day: one meal (into the same or another meal), or the whole
 * day when no meal is given. The copies keep their snapshots.
 */
export async function copyEntries(
  c: { fromDate: string; toDate: string; fromMeal?: string; toMeal?: string },
  key: string = newKey()
): Promise<DiaryEntry[]> {
  return (
    (
      await req<{ entries?: DiaryEntry[] }>('/diary/copy', {
        method: 'POST',
        body: c,
        headers: { 'Idempotency-Key': key }
      })
    ).entries ?? []
  )
}

/** Per meal of a day: foods that usually come with what is already in it. */
export async function companions(date: string): Promise<Record<string, Companion[]>> {
  return (await req<{ meals?: Record<string, Companion[]> }>(`/diary/companions?date=${enc(date)}`)).meals ?? {}
}

export async function savedMeals(): Promise<SavedMeal[]> {
  return (await req<{ items: SavedMeal[] }>('/saved-meals')).items ?? []
}

/** Saves the entries of a meal as a meal to log again later. */
export async function saveMeal(name: string, entryIds: string[]): Promise<SavedMeal> {
  return (await req<{ meal: SavedMeal }>('/saved-meals', { method: 'POST', body: { name, entryIds } })).meal
}

export async function deleteSavedMeal(id: string): Promise<void> {
  await req(`/saved-meals/${enc(id)}`, { method: 'DELETE' })
}

/** Logs every food of a saved meal into a meal of a day. */
export async function logSavedMeal(id: string, date: string, mealSlot: string): Promise<DiaryEntry[]> {
  return (
    (await req<{ entries?: DiaryEntry[] }>(`/saved-meals/${enc(id)}/log`, { method: 'POST', body: { date, mealSlot } }))
      .entries ?? []
  )
}

/**
 * Looks a barcode up: nutrition's own catalogue, then Open Food Facts (the server's lookup chain,
 * nutrition's lookupBarcode). A miss and a code that is not one are answers, not errors.
 */
export async function lookupBarcode(code: string, format?: string): Promise<BarcodeLookup> {
  const q = format && format !== 'unknown' ? `?format=${enc(format)}` : ''
  try {
    const r = (await call(`${FOOD_API}/barcode/${enc(code)}${q}`)) as BarcodeLookup & {
      food?: Food & { id: string | null }
    }
    if (r.status === 'found_transient') return { ...r, food: { ...r.food, id: '' } }
    return r
  } catch (e) {
    const err = (e && typeof e === 'object' ? e : {}) as {
      status?: number
      data?: { status?: string; barcode?: string; providerErrors?: unknown }
    }
    if (err.status === 404 && err.data?.status === 'not_found') {
      const errors = Array.isArray(err.data.providerErrors) ? err.data.providerErrors.map(String) : []
      return { status: 'not_found', barcode: err.data.barcode ?? code, providerErrors: errors }
    }
    if (err.status === 400 && err.data?.status === 'invalid') return { status: 'invalid' }
    throw foodError(e)
  }
}
