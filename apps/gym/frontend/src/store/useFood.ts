// The food diary's state on this device: the days opened lately and their targets, as the server
// last sent them. Apart from the profile store (useStore.js): food lives on the server, in
// nutrition's tables, and is read and written over /api/nutrition/v1 (lib/food-api.ts). The days
// read last are kept on the device, and logging, changing and deleting an entry work without a
// connection: the write waits in an outbox (lib/food-outbox.ts) and is sent once the server answers.
import { create } from 'zustand'
import { useEffect } from 'react'
import * as foodApi from '../lib/food-api.ts'
import { DEFAULT_PREFS, prefsOf, setFoodPrefs, type FoodPrefs } from '../lib/food-prefs.ts'
import { t } from '../lib/i18n-core.js'
import {
  datesOf,
  enqueueAdd,
  enqueueDelete,
  enqueueUpdate,
  flush,
  isOffline,
  isPending,
  loadOutbox,
  pendingEntry,
  saveOutbox,
  withPending,
  type OutboxItem
} from '../lib/food-outbox.ts'
import type {
  SavedMeal,
  DayTargets,
  DiaryDay,
  DiaryEntry,
  EntryPatch,
  Food,
  FoodSettings,
  FoodUser,
  MyServing,
  NewEntry
} from '../types/food.ts'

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
  /** Logs a food; without a connection it waits in the outbox and a waiting entry comes back. `name` is what a waiting entry shows. */
  add: (e: NewEntry, name?: string) => Promise<DiaryEntry>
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
  addMany: (list: NewEntry[], names?: string[]) => Promise<DiaryEntry[]>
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

  /** Diary writes waiting for the server, oldest first (lib/food-outbox.ts). */
  outbox: OutboxItem[]
  /** Foods the server refused once they were sent, to tell the person; cleared when they have seen it. */
  refused: string[]
  clearRefused: () => void
  /** Sends what waits, if the server answers. */
  flushOutbox: () => Promise<void>
}

export type { FoodSettings }

// The settings are remembered on this device, so the first screen after a restart shows the
// person's units and day before nutrition's user is read again.
const PREFS_KEY = 'forklift_food_prefs'
function rememberedPrefs(): FoodPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY)
    if (raw) return prefsOf(JSON.parse(raw) as Parameters<typeof prefsOf>[0])
  } catch {
    /* nothing usable remembered */
  }
  return DEFAULT_PREFS
}
function remember(p: FoodPrefs): void {
  try {
    globalThis.localStorage?.setItem(
      PREFS_KEY,
      JSON.stringify({ energyUnit: p.energyUnit, unitSystem: p.unitSystem, settings: { dayStartHour: p.dayStartHour } })
    )
  } catch {
    /* private mode */
  }
}
const startPrefs = rememberedPrefs()
setFoodPrefs(startPrefs)

const EMPTY: DayState = { day: null, targets: null, training: null, loading: false, error: null }

// The days read last, as the server sent them, so the diary opens without a connection.
const DAYS_KEY = 'forklift_food_days'
const KEEP_DAYS = 14
type Kept = { day: DiaryDay; targets: DayTargets | null; training: DayState['training']; at: number }
function keptDays(): Record<string, Kept> {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(DAYS_KEY) ?? '{}')
    return v && typeof v === 'object' ? (v as Record<string, Kept>) : {}
  } catch {
    return {}
  }
}
function keepDays(all: Record<string, Kept>): void {
  const recent = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, KEEP_DAYS)
  try {
    globalThis.localStorage?.setItem(DAYS_KEY, JSON.stringify(Object.fromEntries(recent)))
  } catch {
    /* full or private */
  }
}
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
const nameOf = (e: NewEntry) => e.custom?.name ?? e.snapshot?.name ?? t('Food')

export const useFood = create<FoodState>((set, get) => {
  // the server's copy of each day; what is shown is that with the outbox on top (withPending)
  const server: Record<string, Kept> = keptDays()
  const shown = (date: string, outbox = get().outbox) => withPending(server[date]?.day ?? null, outbox, date)
  const patchDay = (date: string, p: Partial<DayState>) => {
    if (p.day) {
      server[date] = {
        day: p.day,
        targets: p.targets ?? get().days[date]?.targets ?? null,
        training: p.training ?? get().days[date]?.training ?? null,
        at: Date.now()
      }
      keepDays(server)
      p = { ...p, day: shown(date) }
    }
    set(s => ({ days: { ...s.days, [date]: { ...(s.days[date] ?? EMPTY), ...p } } }))
  }
  const setOutbox = (outbox: OutboxItem[]) => {
    saveOutbox(outbox)
    set(s => ({
      outbox,
      days: Object.fromEntries(
        Object.entries(s.days).map(([d, st]) => [d, { ...st, day: withPending(server[d]?.day ?? null, outbox, d) }])
      )
    }))
  }
  const wait = (fn: (list: OutboxItem[]) => OutboxItem[]) => {
    setOutbox(fn(get().outbox))
    schedule()
  }
  // Totals and subtotals are the server's to work out (unknown stays unknown): after a write
  // the day is read again rather than summed here.
  const reload = (...dates: string[]) =>
    Promise.all([...new Set(dates)].filter(d => get().days[d]).map(d => get().load(d)))

  let loadingUser: Promise<FoodUser> | null = null
  const takeUser = (user: FoodUser) => {
    const prefs = prefsOf(user)
    setFoodPrefs(prefs)
    remember(prefs)
    set({ user, prefs })
  }

  let flushing: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  // while something waits, try again every half minute; going online or back to the app tries at once
  function schedule() {
    if (timer || !get().outbox.length) return
    timer = setTimeout(() => {
      timer = null
      void get().flushOutbox()
    }, 30_000)
  }
  const send = async (x: OutboxItem) => {
    if (x.op === 'add') await foodApi.addEntry(x.body, x.key)
    else if (x.op === 'update') await foodApi.updateEntry(x.id, x.patch)
    else await foodApi.deleteEntry(x.id)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      void get().flushOutbox()
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void get().flushOutbox()
    })
  }
  queueMicrotask(() => {
    if (get().outbox.length) void get().flushOutbox()
  })

  const startOutbox = loadOutbox()
  return {
    outbox: startOutbox,
    refused: [],
    clearRefused() {
      set({ refused: [] })
    },
    flushOutbox() {
      flushing ??= (async () => {
        const list = get().outbox
        if (!list.length) return
        const r = await flush(list, send)
        const done = new Set([...r.sent, ...r.refused].map(x => x.key))
        setOutbox(get().outbox.filter(x => !done.has(x.key)))
        if (r.refused.length)
          set(s => ({ refused: [...s.refused, ...r.refused.map(x => (x.op === 'add' ? x.name : t('A change')))] }))
        await reload(...[...r.sent, ...r.refused].flatMap(datesOf))
        schedule()
      })().finally(() => {
        flushing = null
      })
      return flushing
    },
    days: Object.fromEntries(
      Object.entries(server).map(([d, k]) => [
        d,
        { ...EMPTY, day: withPending(k.day, startOutbox, d), targets: k.targets, training: k.training }
      ])
    ),
    user: null,
    prefs: startPrefs,
    loadUser() {
      // several screens ask at once on a cold start: one request answers them all
      loadingUser ??= foodApi
        .getMe()
        .then(user => {
          takeUser(user)
          return user
        })
        .finally(() => {
          loadingUser = null
        })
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
        patchDay(date, {
          day,
          targets: info?.current ?? null,
          training: info?.day ?? null,
          loading: false,
          error: null
        })
        if (get().outbox.length) void get().flushOutbox()
      } catch (e) {
        const kept = server[date]
        if (kept && isOffline(e)) {
          patchDay(date, {
            day: kept.day,
            targets: kept.targets,
            training: kept.training,
            loading: false,
            error: t('You are offline. This is the day as this device last saw it.')
          })
        } else patchDay(date, { loading: false, error: (e as Error).message })
      }
    },
    async add(e, name) {
      const key = newKey()
      try {
        const entry = await foodApi.addEntry(e, key)
        await reload(e.date)
        return entry
      } catch (err) {
        if (!isOffline(err)) throw err
        const list = enqueueAdd(get().outbox, e, name ?? nameOf(e), key)
        wait(() => list)
        return pendingEntry(list[list.length - 1] as Extract<OutboxItem, { op: 'add' }>)
      }
    },
    async update(e, patch) {
      if (isPending(e.id)) {
        wait(list => enqueueUpdate(list, e, patch, newKey()))
        return { ...e, ...patch }
      }
      try {
        const entry = await foodApi.updateEntry(e.id, patch)
        await reload(e.date, entry.date)
        return entry
      } catch (err) {
        if (!isOffline(err)) throw err
        wait(list => enqueueUpdate(list, e, patch, newKey()))
        return { ...e, ...patch }
      }
    },
    async remove(e) {
      if (isPending(e.id)) {
        wait(list => enqueueDelete(list, e, newKey()))
        return
      }
      try {
        await foodApi.deleteEntry(e.id)
        await reload(e.date)
      } catch (err) {
        if (!isOffline(err)) throw err
        wait(list => enqueueDelete(list, e, newKey()))
      }
    },
    async restore(e) {
      return get().add(foodApi.againOf(e), e.name)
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
      try {
        for (const e of list) await foodApi.deleteEntry(e.id)
      } finally {
        await reload(...list.map(e => e.date))
      }
    },

    savedMeals: null,
    async loadSavedMeals() {
      set({ savedMeals: await foodApi.savedMeals() })
    },
    async saveMeal(name, entries) {
      const meal = await foodApi.saveMeal(
        name,
        entries.map(e => e.id)
      )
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
    async addMany(list, names) {
      const out: DiaryEntry[] = []
      for (const [i, e] of list.entries()) out.push(await get().add(e, names?.[i]))
      return out
    },
    async logLast(f, date, mealSlot) {
      if (!f.last) return null
      return get().add(
        { date, mealSlot, foodId: f.id, amount: f.last.amount, unit: f.last.unit, sourceKind: 'recent' },
        f.name
      )
    },

    favourites: null,
    async loadFavourites() {
      set({ favourites: await foodApi.favourites() })
    },
    async setFavourite(f, on) {
      const before = get().favourites
      if (before)
        set({ favourites: on ? [f, ...before.filter(x => x.id !== f.id)] : before.filter(x => x.id !== f.id) })
      try {
        await foodApi.setFavourite(f.id, on)
      } catch (e) {
        set({ favourites: before })
        throw e
      }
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
    }
  }
})

/** One day's state, loaded the first time it is shown. */
export const dayState =
  (date: string) =>
  (s: FoodState): DayState =>
    s.days[date] ?? EMPTY

/**
 * The person's food settings, for a screen that shows energy, amounts or "today": re-renders when
 * they change, and reads nutrition's user once if nothing has yet.
 */
export function useFoodPrefs(): FoodPrefs {
  const prefs = useFood(s => s.prefs)
  useEffect(() => {
    if (!useFood.getState().user)
      useFood
        .getState()
        .loadUser()
        .catch(() => {})
  }, [])
  return prefs
}
