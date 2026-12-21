// Logging something from the food list (components/FoodList.tsx): a food or a recipe from the amount
// sheet, at its own start and into the meal asked for, or at once with a row's +.
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { amountLabel, basisOf, defaultAmount, nutrientsFor } from '../lib/food-amount.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { withOwnServings } from '../lib/food-shortcuts.ts'
import { recipeBasis } from '../lib/recipe.ts'
import type { ItemActions } from './FoodLibraryMenu.tsx'
import { foodAmountSheet, type AmountChoice } from './FoodAmountSheet.tsx'
import type { DiaryEntry, Food, MyServing, NewEntry, NutritionBasis, Recipe } from '@forklift/contract/food/types'

export interface Loggable {
  name: string
  brand?: string | null
  basis: NutritionBasis
  /** where its amount starts: the portion logged last time, else the food's own */
  start: { amount: number; unit: string }
  /** what the server logs it from: a food or a recipe */
  ref: { foodId: string } | { recipeId: string }
  sourceKind: NewEntry['sourceKind']
  /** the food itself, which can be made a favourite; a recipe cannot */
  food?: Food
}

/** The day and the meal it goes into, and the meals it can be moved to in the sheet. */
export interface LogInto {
  date: string
  meal: string
  meals: { id: string; name: string }[]
}

/** A food to log, with the portions this person named for it. */
export function foodToLog(f: Food, kind: NewEntry['sourceKind'], mine: readonly MyServing[] = []): Loggable {
  return {
    name: f.name,
    brand: f.brand,
    basis: withOwnServings(basisOf(f), f.id, mine),
    start: f.last ?? defaultAmount(basisOf(f)),
    ref: { foodId: f.id },
    // one eaten before is eaten again, however it was found
    sourceKind: kind === 'search' && f.last ? 'recent' : kind,
    food: f
  }
}

/** One portion of a recipe. */
export const recipeToLog = (r: Recipe): Loggable => ({
  name: r.name,
  basis: recipeBasis(r, t('portion')),
  start: { amount: 1, unit: 'serving:portion' },
  ref: { recipeId: r.id },
  sourceKind: 'recipe'
})

/** "118 g", "1 × portion": what a row's + logs. */
export const portionText = (item: Loggable): string =>
  amountLabel(item.basis, item.start.amount, item.start.unit, fmtNum)
/** Its kcal, when it says. */
export const portionKcal = (item: Loggable): number | null =>
  nutrientsFor(item.basis, item.start.amount, item.start.unit)?.energy ?? null

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const mealName = (into: LogInto, id: string): string | null => {
  const m = into.meals.find(x => x.id === id)
  return m ? mealLabel(m) : null
}
const add = (item: Loggable, date: string, c: AmountChoice) =>
  diary.add(
    { date, mealSlot: c.meal, amount: c.amount, unit: c.unit, sourceKind: item.sourceKind, ...item.ref },
    item.name,
    c.basis
  )

/** The amount sheet; `done` once it is logged. `actions` are for one's own: edit, duplicate, delete. */
export function logSheet(item: Loggable, into: LogInto, o: { done: () => void; actions?: ItemActions }): void {
  foodAmountSheet({
    ...o.actions,
    name: item.name,
    brand: item.brand,
    // the sheet adds the person's own portions itself, so one forgotten there is gone
    basis: item.food ? basisOf(item.food) : item.basis,
    amount: item.start.amount,
    unit: item.start.unit,
    meal: into.meal,
    meals: into.meals,
    action: t('Log'),
    foodId: item.food?.id,
    favourite: item.food,
    onSave: async c => {
      await add(item, into.date, c)
      const name = mealName(into, c.meal)
      toast(name ? t('Added to {0}', name) : t('Added'))
      o.done()
    }
  })
}

/** Runs a log in one tap: says what went where, with Undo, or why it did not. */
export async function logNow(name: string, into: LogInto, run: () => Promise<DiaryEntry[]>): Promise<void> {
  try {
    const made = await run()
    const meal = mealName(into, into.meal)
    toast(t('Logged {0}', name) + (meal ? ` · ${meal}` : ''), {
      action: t('Undo'),
      onAction: () => {
        // one that still waits for a connection is taken back here, not on the server
        const [one, ...more] = made
        const undo = one && !more.length ? diary.remove(one) : diary.removeMany(made)
        undo.catch(e => toast((e as Error).message))
      }
    })
  } catch (e) {
    toast((e as Error).message)
  }
}

/** A row's +: the portion the row shows, into the meal, staying on the list for the next one. */
export const logAgain = (item: Loggable, into: LogInto): Promise<void> =>
  logNow(item.name, into, async () => [
    await add(item, into.date, { ...item.start, meal: into.meal, basis: item.basis })
  ])
