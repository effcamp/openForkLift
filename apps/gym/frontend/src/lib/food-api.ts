// The food diary's calls to nutrition's handlers, which the one API serves at /api/nutrition/v1
// behind the gym's own sign-in (apps/gym/api/nutrition.js). Same transport as everything else
// (lib/api.js): the browser's session cookie, or the phone's device token.
import { api } from './api.js'
import { t } from './i18n-core.js'
import type { DayTargets, DiaryDay, DiaryEntry, EntryPatch, Food, NewEntry } from '../types/food.ts'

export const FOOD_API = '/api/nutrition/v1'

type Fetch = (path: string, opts?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<unknown>
let call: Fetch = api as Fetch
/** Tests hand in their own transport. */
export function _setTransport(fn: Fetch | null): void { call = fn ?? (api as Fetch) }

/**
 * An error a person can read. Nutrition answers `{ error: { code, message } }`, which lib/api.js
 * reads as a plain string and so turns into "[object Object]"; its message is English and meant
 * for developers, so the app says what happened in its own words.
 */
export function foodError(e: unknown): Error & { status?: number; code?: string } {
  const err = (e && typeof e === 'object' ? e : {}) as { status?: number; code?: string; message?: string; data?: { error?: unknown } }
  const inner = err.data && typeof err.data.error === 'object' && err.data.error ? err.data.error as { code?: string } : null
  const code = inner?.code ?? err.code
  let message: string
  if (err.status === 401) message = t('Sign in again to see your food.')
  else if (err.status === 503) message = t('The food diary is not available on this server yet.')
  else if (err.status === 404) message = t('That is not there any more.')
  else if (err.status && err.status < 500 && inner) message = t('The server did not take that. Check the amount and try again.')
  else if (err.code === 'not-paired' || err.code === 'timeout' || !err.status) message = err.message && err.code ? err.message : t('Could not reach the server. Check your connection.')
  else message = t('Something went wrong. Try again.')
  return Object.assign(new Error(message), { status: err.status, code })
}

/** A call to nutrition's handlers, its errors in words a person can read (foodError). */
export async function req<T>(path: string, opts?: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<T> {
  const init = opts ? { method: opts.method, headers: opts.headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) } : undefined
  try { return await call(FOOD_API + path, init) as T }
  catch (e) { throw foodError(e) }
}

const enc = encodeURIComponent

export const getDay = (date: string) => req<DiaryDay>(`/diary/${enc(date)}`)

/** The targets that hold on a day (training or rest day included), or null when none are set. */
export async function getTargets(date: string): Promise<DayTargets | null> {
  const r = await req<{ current: DayTargets | null }>(`/me/targets?date=${enc(date)}`)
  return r.current ?? null
}

export async function searchFoods(q: string, page = 1): Promise<{ items: Food[]; hasMore: boolean }> {
  const r = await req<{ items: Food[]; hasMore: boolean }>(`/foods?q=${enc(q)}&page=${page}&pageSize=20&remember=1`)
  return { items: r.items ?? [], hasMore: !!r.hasMore }
}

export async function recentFoods(): Promise<Food[]> {
  return (await req<{ items: Food[] }>('/foods/recent')).items ?? []
}

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`)

/** Logs a food. The Idempotency-Key makes a retry of the same tap log it once (nutrition's server/idempotency.ts). */
export async function addEntry(e: NewEntry, key: string = newKey()): Promise<DiaryEntry> {
  return (await req<{ entry: DiaryEntry }>('/diary/entries', { method: 'POST', body: e, headers: { 'Idempotency-Key': key } })).entry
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
      name: e.name, brand: e.brand, source: s.source, basisUnit: s.basisUnit, nutrients: s.nutrients, servings: s.servings ?? [],
      defaultServingId: s.defaultServingId ?? null, license: s.license ?? null, attribution: s.attribution ?? null,
    },
  }
}

export async function updateEntry(id: string, patch: EntryPatch): Promise<DiaryEntry> {
  return (await req<{ entry: DiaryEntry }>(`/diary/entries/${enc(id)}`, { method: 'PATCH', body: patch })).entry
}

export async function deleteEntry(id: string): Promise<void> {
  await req(`/diary/entries/${enc(id)}`, { method: 'DELETE' })
}
