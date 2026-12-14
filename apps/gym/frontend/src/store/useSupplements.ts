// The supplement stack on this device: the days opened lately, with their doses as the server last
// sent them (root docs/WAVE3.md step 3, area 5). Like the diary (store/useFood.ts) it lives on the
// server, in nutrition's tables, and is online only for now. A dose taken adds its nutrients to
// the day's totals, so the diary day is read again after one.
import { create } from 'zustand'
import * as api from '../lib/supplement-api.ts'
import { useFood } from './useFood.ts'
import type { Intake, StackItem } from '../types/food.ts'

interface StackState {
  items: StackItem[] | null
  loading: boolean
  error: string | null
}

interface SupplementsState {
  stacks: Record<string, StackState>
  /** Reads the stack with the doses due on a day; the last copy stays on screen meanwhile. */
  load: (date: string) => Promise<void>
  /** Takes a supplement on a day: a scheduled dose, or an extra one without a time. */
  take: (
    item: { supplementId: string; countsTowardTotals?: boolean },
    date: string,
    scheduledTime: string | null,
    servings: number
  ) => Promise<Intake>
  /** Every dose on the list, one after the other, then reads the day once. */
  takeAll: (list: { item: StackItem; time: string; servings: number }[], date: string) => Promise<number>
  /** Takes back a dose (undo, or the history's delete). */
  untake: (intake: Intake) => Promise<void>
  /** The stack changed (added, removed, a new schedule): the days on screen read theirs again. */
  changed: () => Promise<void>
}

const EMPTY: StackState = { items: null, loading: false, error: null }

export const useSupplements = create<SupplementsState>((set, get) => {
  const patch = (date: string, p: Partial<StackState>) =>
    set(s => ({ stacks: { ...s.stacks, [date]: { ...(s.stacks[date] ?? EMPTY), ...p } } }))
  // the supplements count toward the day's totals, which the server works out
  const reloadDay = (date: string) =>
    useFood.getState().days[date] ? useFood.getState().load(date) : Promise.resolve()
  const reload = (date: string) => Promise.all([get().stacks[date] ? get().load(date) : null, reloadDay(date)])

  return {
    stacks: {},
    async load(date) {
      patch(date, { loading: true })
      try {
        patch(date, { items: await api.getStack(date), loading: false, error: null })
      } catch (e) {
        patch(date, { loading: false, error: (e as Error).message })
      }
    },
    async take(item, date, scheduledTime, servings) {
      const intake = await api.takeIntake({
        supplementId: item.supplementId,
        servings,
        date,
        scheduledTime,
        ...(item.countsTowardTotals === undefined ? {} : { countsTowardTotals: item.countsTowardTotals })
      })
      await reload(date)
      return intake
    },
    async takeAll(list, date) {
      let n = 0
      try {
        for (const d of list) {
          await api.takeIntake({ supplementId: d.item.supplementId, servings: d.servings, date, scheduledTime: d.time })
          n++
        }
      } finally {
        await reload(date)
      }
      return n
    },
    async untake(intake) {
      await api.deleteIntake(intake.id)
      await reload(intake.date)
    },
    async changed() {
      await Promise.all(Object.keys(get().stacks).map(d => get().load(d)))
    }
  }
})

/** One day's stack, loaded the first time it is shown. */
export const stackState =
  (date: string) =>
  (s: SupplementsState): StackState =>
    s.stacks[date] ?? EMPTY
