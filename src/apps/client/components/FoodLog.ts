// Logging something from the food list (components/FoodList.tsx): a food or a recipe from the amount
// sheet, at its own start and into the meal asked for, or at once with a row's +.
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { namesNow } from '../store/useFoodNames.ts'
import { basisNow } from '../store/useFoodWeights.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { amountLabel, basisOf, defaultAmount, nutrientsFor } from '../lib/food-amount.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { withOwnServings } from '../lib/food-shortcuts.ts'
import { loggedText, shortName } from '../lib/food-name.ts'
import { rememberPortion } from '../lib/food-queries.ts'
import { recipeBasis } from '../lib/recipe.ts'
import type { ItemActions } from './FoodLibraryMenu.tsx'
import { usedUpAction } from './PantryActions.tsx'
import { foodAmountSheet, type AmountChoice } from './FoodAmountSheet.tsx'
import type { DiaryEntry, Food, MyServing, NewEntry, NutritionBasis, Recipe } from '@forklift/contract/food/types'

export interface Loggable {
  /** its real one, which is what an entry that waits is kept with */
  name: string
  /** the name as the list shows it, for what is said once it is logged */
  short: string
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

/** A food to log, with the portions this person named for it (`mine`, once they are known). */
export function foodToLog(f: Food, kind: NewEntry['sourceKind'], mine?: readonly MyServing[]): Loggable {
  const own = basisNow(f)
  const basis = withOwnServings(own, f.id, mine ?? [])
  // a portion of one's own that was forgotten since cannot be logged again, nor a cup nobody knows the weight of
  const gone = mine && f.last && !nutrientsFor(basis, f.last.amount, f.last.unit)
  return {
    name: f.name,
    short: shortName(f, namesNow()),
    brand: f.brand,
    basis,
    start: (!gone && f.last) || defaultAmount(own),
    ref: { foodId: f.id },
    // one eaten before is eaten again, however it was found
    sourceKind: kind === 'search' && f.last ? 'recent' : kind,
    food: f
  }
}

/** One portion of a recipe. */
export const recipeToLog = (r: Recipe): Loggable => ({
  name: r.name,
  short: r.name,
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

type ToastOpts = Parameters<ReturnType<typeof useUI.getState>['toast']>[1]
const toast = (msg: string, opts?: ToastOpts) => useUI.getState().toast(msg, opts)
const mealName = (into: LogInto, id: string): string | null => {
  const m = into.meals.find(x => x.id === id)
  return m ? mealLabel(m) : null
}
/** Logs it, and says how the lists' portion goes back when it is undone. */
const add = async (
  item: Loggable,
  date: string,
  c: AmountChoice
): Promise<{ entry: DiaryEntry; undone: () => void }> => {
  const entry = await diary.add(
    { date, mealSlot: c.meal, amount: c.amount, unit: c.unit, sourceKind: item.sourceKind, ...item.ref },
    item.name,
    c.basis
  )
  const id = item.food?.id
  if (!id) return { entry, undone: () => {} }
  const before = rememberPortion(id, { amount: c.amount, unit: c.unit, mealSlot: c.meal })
  return { entry, undone: () => void rememberPortion(id, before ?? null) }
}

/** Says what went where, with Undo, and Used up for what is in the pantry. */
function sayLogged(name: string, meal: string | null, made: DiaryEntry[], undone?: () => void, food?: Food): void {
  const more = usedUpAction(food)
  toast(loggedText(name, meal, !!more), {
    action: t('Undo'),
    onAction: () => {
      // one that still waits for a connection is taken back here, not on the server
      const [one, ...more] = made
      const undo: Promise<unknown> = one && !more.length ? diary.remove(one) : diary.removeMany(made)
      undo.then(undone).catch(e => toast((e as Error).message))
    },
    more
  })
}

/** The amount sheet; once it is logged you are back where it was opened. `actions` are for one's own: edit, duplicate, delete. */
export function logSheet(item: Loggable, into: LogInto, actions?: ItemActions): void {
  foodAmountSheet({
    ...actions,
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
      const { entry, undone } = await add(item, into.date, c)
      sayLogged(item.short, mealName(into, c.meal), [entry], undone, item.food)
    }
  })
}

/** Runs a log in one tap: says what went where, with Undo, or why it did not. */
export async function logNow(
  name: string,
  into: LogInto,
  run: () => Promise<{ made: DiaryEntry[]; undone?: () => void; food?: Food | undefined }>
): Promise<void> {
  try {
    const { made, undone, food } = await run()
    sayLogged(name, mealName(into, into.meal), made, undone, food)
  } catch (e) {
    toast((e as Error).message)
  }
}

/** A row's +: the portion the row shows, into the meal, staying on the list for the next one. */
export const logAgain = (item: Loggable, into: LogInto): Promise<void> =>
  logNow(item.short, into, async () => {
    const { entry, undone } = await add(item, into.date, { ...item.start, meal: into.meal, basis: item.basis })
    return { made: [entry], undone, food: item.food }
  })
