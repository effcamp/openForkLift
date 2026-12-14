// The food diary's state on this device: the days opened lately and their targets, as the server
// last sent them. Apart from the profile store (useStore.js): food lives on the server, in
// nutrition's tables, and is read and written over /api/nutrition/v1 (lib/food-api.ts). Online
// only for now; an outbox for offline logging is a later step (root docs/WAVE3.md, step 3).
import { create } from 'zustand'
import * as foodApi from '../lib/food-api.ts'
import type { DayTargets, DiaryDay, DiaryEntry, EntryPatch, FoodSettings, FoodUser, NewEntry } from '../types/food.ts'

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
  /** Nutrition's user and its settings (targets, the check-in), once read. */
  user: FoodUser | null
  loadUser: () => Promise<FoodUser>
  patchSettings: (s: Parameters<typeof foodApi.patchSettings>[0]) => Promise<FoodUser>
  /** The targets changed: the days on screen read theirs again. */
  targetsChanged: () => Promise<void>
}

export type { FoodSettings }

const EMPTY: DayState = { day: null, targets: null, training: null, loading: false, error: null }

export const useFood = create<FoodState>((set, get) => {
  const patchDay = (date: string, p: Partial<DayState>) =>
    set(s => ({ days: { ...s.days, [date]: { ...(s.days[date] ?? EMPTY), ...p } } }))
  // Totals and subtotals are the server's to work out (unknown stays unknown): after a write
  // the day is read again rather than summed here.
  const reload = (...dates: string[]) => Promise.all([...new Set(dates)].filter(d => get().days[d]).map(d => get().load(d)))

  return {
    days: {},
    user: null,
    async loadUser() {
      const user = await foodApi.getMe()
      set({ user })
      return user
    },
    async patchSettings(settings) {
      const user = await foodApi.patchSettings(settings)
      set({ user })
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
  }
})

/** One day's state, loaded the first time it is shown. */
export const dayState = (date: string) => (s: FoodState): DayState => s.days[date] ?? EMPTY
