// The food diary's state on this device: the days opened lately and their targets, as the server
// last sent them. Apart from the profile store (useStore.js): food lives on the server, in
// nutrition's tables, and is read and written over /api/nutrition/v1 (lib/food-api.ts). Online
// only for now; an outbox for offline logging is a later step (root docs/WAVE3.md, step 3).
import { create } from 'zustand'
import { useEffect } from 'react'
import * as foodApi from '../lib/food-api.ts'
import { DEFAULT_PREFS, prefsOf, setFoodPrefs, type FoodPrefs } from '../lib/food-prefs.ts'
import type { SavedMeal, DayTargets, DiaryDay, DiaryEntry, EntryPatch, Food, FoodSettings, FoodUser, MyServing, NewEntry } from '../types/food.ts'

interface DayState {
  day: DiaryDay | null
  targets: DayTargets | null
  /** a training day (true), a rest day (false) or neither (null), and what that adds to the energy */
  training: { training: boolean | null; delta: number } | null
  loading: boolean
  error: string | null
}

interface FoodState {
  days: Record<string, DayState>
  /** Reads a day and its targets from the server; the last copy stays on screen meanwhile. */
  load: (date: string) => Promise<void>
  add: (e: NewEntry) => Promise<DiaryEntry>
  update: (e: DiaryEntry, patch: EntryPatch) => Promise<DiaryEntry>
  remove: (e: DiaryEntry) => Promise<void>
  /** Logs a deleted entry again, as it was. */
  restore: (e: DiaryEntry) => Promise<DiaryEntry>
  /** The same entry again, next to it. */
  duplicate: (e: DiaryEntry) => Promise<DiaryEntry>
  /** Copies a meal or a whole day into `toDate` (lib/food-api.ts copyEntries). */
  copy: (c: { fromDate: string; toDate: string; fromMeal?: string; toMeal?: string }) => Promise<DiaryEntry[]>
  /** Deletes several entries (Undo after a copy), then reads their days once. */
  removeMany: (list: DiaryEntry[]) => Promise<void>

  /** The saved meals, once read; null until then. */
  savedMeals: SavedMeal[] | null
  loadSavedMeals: () => Promise<void>
  saveMeal: (name: string, entries: DiaryEntry[]) => Promise<SavedMeal>
  deleteSavedMeal: (id: string) => Promise<void>
  logSavedMeal: (id: string, date: string, mealSlot: string) => Promise<DiaryEntry[]>
  /** Logs several foods one after the other (describe your meal), then reads the day once. */
  addMany: (list: NewEntry[]) => Promise<DiaryEntry[]>
  /** Eat again: a food logged before, at the portion logged last time. */
  logLast: (f: Food, date: string, mealSlot: string) => Promise<DiaryEntry | null>

  /** The favourite foods, once read; null until then. */
  favourites: Food[] | null
  loadFavourites: () => Promise<void>
  /** Marks or unmarks a favourite; the list follows at once and goes back if the server says no. */
  setFavourite: (f: Food, on: boolean) => Promise<void>

  /** This person's own portions for every food ("my scoop"), once read; null until then. */
  servings: MyServing[] | null
  loadServings: () => Promise<void>
  addServing: (s: { foodId: string; label: string; quantity: number; unit: 'g' | 'ml' }) => Promise<MyServing>
  removeServing: (id: string) => Promise<void>
  /** Nutrition's user and its settings (targets, the check-in), once read. */
  user: FoodUser | null
  loadUser: () => Promise<FoodUser>
  patchSettings: (s: Parameters<typeof foodApi.patchSettings>[0]) => Promise<FoodUser>
  /** kcal or kJ, metric or imperial and settings; the days on screen are read again (meals, day start). */
  patchMe: (body: Parameters<typeof foodApi.patchMe>[0]) => Promise<FoodUser>
  /** kcal or kJ, metric or imperial and the day start, as last read (or remembered on this device) */
  prefs: FoodPrefs
  /** The targets changed: the days on screen read theirs again. */
  targetsChanged: () => Promise<void>
}

export type { FoodSettings }

// The settings are remembered on this device, so the first screen after a restart shows the
// person's units and day before nutrition's user is read again.
const PREFS_KEY = 'forklift_food_prefs'
function rememberedPrefs(): FoodPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY)
    if (raw) return prefsOf(JSON.parse(raw) as Parameters<typeof prefsOf>[0])
  } catch { /* nothing usable remembered */ }
  return DEFAULT_PREFS
}
function remember(p: FoodPrefs): void {
  try { globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify({ energyUnit: p.energyUnit, unitSystem: p.unitSystem, settings: { dayStartHour: p.dayStartHour } })) } catch { /* private mode */ }
}
const startPrefs = rememberedPrefs()
setFoodPrefs(startPrefs)

const EMPTY: DayState = { day: null, targets: null, training: null, loading: false, error: null }

export const useFood = create<FoodState>((set, get) => {
  const patchDay = (date: string, p: Partial<DayState>) =>
    set(s => ({ days: { ...s.days, [date]: { ...(s.days[date] ?? EMPTY), ...p } } }))
  // Totals and subtotals are the server's to work out (unknown stays unknown): after a write
  // the day is read again rather than summed here.
  const reload = (...dates: string[]) => Promise.all([...new Set(dates)].filter(d => get().days[d]).map(d => get().load(d)))

  let loadingUser: Promise<FoodUser> | null = null
  const takeUser = (user: FoodUser) => {
    const prefs = prefsOf(user)
    setFoodPrefs(prefs)
    remember(prefs)
    set({ user, prefs })
  }

  return {
    days: {},
    user: null,
    prefs: startPrefs,
    loadUser() {
      // several screens ask at once on a cold start: one request answers them all
      loadingUser ??= foodApi.getMe().then(user => { takeUser(user); return user }).finally(() => { loadingUser = null })
      return loadingUser
    },
    async patchSettings(settings) {
      const user = await foodApi.patchSettings(settings)
      takeUser(user)
      return user
    },
    async patchMe(body) {
      const user = await foodApi.patchMe(body)
      takeUser(user)
      // meal names and the day start change what a day reads like: read the days kept here again
      if (body.settings?.mealSlots || body.settings?.dayStartHour !== undefined) set({ days: {} })
      return user
    },
    async targetsChanged() {
      await reload(...Object.keys(get().days))
    },
    async load(date) {
      patchDay(date, { loading: true })
      try {
        const [day, info] = await Promise.all([foodApi.getDay(date), foodApi.getTargetsInfo(date).catch(() => null)])
        patchDay(date, { day, targets: info?.current ?? null, training: info?.day ?? null, loading: false, error: null })
      } catch (e) {
        patchDay(date, { loading: false, error: (e as Error).message })
      }
    },
    async add(e) {
      const entry = await foodApi.addEntry(e)
      await reload(e.date)
      return entry
    },
    async update(e, patch) {
      const entry = await foodApi.updateEntry(e.id, patch)
      await reload(e.date, entry.date)
      return entry
    },
    async remove(e) {
      await foodApi.deleteEntry(e.id)
      await reload(e.date)
    },
    async restore(e) {
      const entry = await foodApi.addEntry(foodApi.againOf(e))
      await reload(e.date)
      return entry
    },
    async duplicate(e) {
      const entry = await foodApi.duplicateEntry(e.id)
      await reload(e.date)
      return entry
    },
    async copy(c) {
      const out = await foodApi.copyEntries(c)
      await reload(c.toDate)
      return out
    },
    async removeMany(list) {
      try { for (const e of list) await foodApi.deleteEntry(e.id) }
      finally { await reload(...list.map(e => e.date)) }
    },

    savedMeals: null,
    async loadSavedMeals() {
      set({ savedMeals: await foodApi.savedMeals() })
    },
    async saveMeal(name, entries) {
      const meal = await foodApi.saveMeal(name, entries.map(e => e.id))
      set({ savedMeals: await foodApi.savedMeals() })
      // the entries it was made from now count as that meal: read their days again
      await reload(...entries.map(e => e.date))
      return meal
    },
    async deleteSavedMeal(id) {
      await foodApi.deleteSavedMeal(id)
      set(st => ({ savedMeals: (st.savedMeals ?? []).filter(m => m.id !== id) }))
    },
    async logSavedMeal(id, date, mealSlot) {
      const out = await foodApi.logSavedMeal(id, date, mealSlot)
      await reload(date)
      return out
    },
    async addMany(list) {
      const out: DiaryEntry[] = []
      try { for (const e of list) out.push(await foodApi.addEntry(e)) }
      finally { await reload(...list.map(e => e.date)) }
      return out
    },
    async logLast(f, date, mealSlot) {
      if (!f.last) return null
      return get().add({ date, mealSlot, foodId: f.id, amount: f.last.amount, unit: f.last.unit, sourceKind: 'recent' })
    },

    favourites: null,
    async loadFavourites() {
      set({ favourites: await foodApi.favourites() })
    },
    async setFavourite(f, on) {
      const before = get().favourites
      if (before) set({ favourites: on ? [f, ...before.filter(x => x.id !== f.id)] : before.filter(x => x.id !== f.id) })
      try { await foodApi.setFavourite(f.id, on) }
      catch (e) { set({ favourites: before }); throw e }
    },

    servings: null,
    async loadServings() {
      set({ servings: await foodApi.myServings() })
    },
    async addServing(s) {
      const made = await foodApi.addMyServing(s)
      // the same name again replaces the old size
      set(st => ({ servings: [...(st.servings ?? []).filter(x => x.id !== made.id), made] }))
      return made
    },
    async removeServing(id) {
      await foodApi.removeMyServing(id)
      set(st => ({ servings: (st.servings ?? []).filter(x => x.id !== id) }))
    },
  }
})

/** One day's state, loaded the first time it is shown. */
export const dayState = (date: string) => (s: FoodState): DayState => s.days[date] ?? EMPTY

/**
 * The person's food settings, for a screen that shows energy, amounts or "today": re-renders when
 * they change, and reads nutrition's user once if nothing has yet.
 */
export function useFoodPrefs(): FoodPrefs {
  const prefs = useFood(s => s.prefs)
  useEffect(() => { if (!useFood.getState().user) useFood.getState().loadUser().catch(() => {}) }, [])
  return prefs
}
