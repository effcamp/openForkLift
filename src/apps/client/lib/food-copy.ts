// The rules behind logging a meal or a day again: when the
// day offers to repeat yesterday, what an empty meal offers from the day before, the days a meal
// can be copied to, and how a group of foods reads in one line. Pure, with tests beside them; the
// screen is views/Food.tsx.
import type { DiaryDay, DiaryEntry, DiaryMeal, NewEntry } from '@forklift/contract/food/types'
import { addDays } from '@forklift/core/time'
import { MACROS } from './food-day.ts'
import { shownName, type Names } from './food-names.ts'
import { isPending } from './food-outbox.ts'

const hasFood = (d: DiaryDay) => d.meals.some(m => m.entries.length > 0)

/**
 * How many entries "Repeat yesterday" would copy: those of the day before, its drinks too, but only while
 * this day has no food yet (a copy on top of a logged day doubles it). 0 when there is nothing to offer.
 * The server copies what it has, into the meals of the settings (`slots`).
 */
export function repeatCount(day: DiaryDay | null, before: DiaryDay | null, slots?: readonly { id: string }[]): number {
  if (!day || !before || hasFood(day)) return 0
  const sent = (list: readonly { id: string }[]) => list.filter(e => !isPending(e.id)).length
  const foods = before.meals
    .filter(m => !slots || slots.some(s => s.id === m.id))
    .reduce((n, m) => n + sent(m.entries), 0)
  return foods && foods + sent(before.drinks.entries)
}

/** Whether two entries hold the same energy and macros. */
export const sameNumbers = (a: DiaryEntry, b: DiaryEntry): boolean =>
  MACROS.every(k => Math.abs((a.nutrients[k] ?? 0) - (b.nutrients[k] ?? 0)) < 0.5)

/** A meal to copy to another day, or the whole day when no meal is given. */
export interface Copy {
  fromDate: string
  toDate: string
  fromMeal?: string
  toMeal?: string
}

const underWay = new Set<Copy>()
/** How long after a copy a tap still counts as one more on the same button. */
const JUST_DONE_MS = 600

/**
 * Makes a copy, unless one into the same meal or day is under way or was just made: that is the second
 * tap of a double one, and would put every food there twice. Null when it did nothing.
 */
export async function copyOnce<T>(c: Copy, make: () => Promise<T>): Promise<T | null> {
  for (const o of underWay) if (o.toDate === c.toDate && (!o.toMeal || !c.toMeal || o.toMeal === c.toMeal)) return null
  underWay.add(c)
  try {
    const made = await make()
    setTimeout(() => underWay.delete(c), JUST_DONE_MS)
    return made
  } catch (e) {
    underWay.delete(c)
    throw e
  }
}

/** The same meal the day before, when this one is still empty and that one is not. */
export function mealBefore(meal: DiaryMeal, before: DiaryDay | null): DiaryMeal | null {
  if (meal.entries.length) return null
  const m = before?.meals.find(x => x.id === meal.id)
  return m && m.entries.length ? m : null
}

/** "Eggs, Bananas +2": the first words of the first names, and how many more. */
export function shortNames(items: readonly { name: string; foodId?: string | null }[], names: Names, n = 2): string {
  const head = items
    .slice(0, n)
    .map(i => shownName(names, i.foodId, i.name).split(',')[0]!.trim())
    .join(', ')
  return items.length > n ? `${head} +${items.length - n}` : head
}

/** The days after `date` a meal can be copied to, one week of them. */
export function nextDays(date: string, n = 7): string[] {
  return Array.from({ length: n }, (_, i) => addDays(date, i + 1))
}

const againAt = (e: DiaryEntry): NewEntry => ({
  date: e.date,
  mealSlot: e.mealSlot,
  amount: e.amount,
  unit: e.unit,
  sourceKind: 'copy'
})

/** The body that logs an entry again as it was (undo after a delete): same food, amount, meal and day. */
export function againOf(e: DiaryEntry): NewEntry {
  if (e.recipeId) return { ...againAt(e), recipeId: e.recipeId }
  if (e.foodId) return { ...againAt(e), foodId: e.foodId }
  return frozenOf(e)
}

/** The same by the entry's own numbers, whatever became of its food or recipe. */
export function frozenOf(e: DiaryEntry): NewEntry {
  const s = e.snapshot
  return {
    ...againAt(e),
    snapshot: {
      name: e.name,
      brand: e.brand,
      source: s.source,
      basisUnit: s.basisUnit,
      nutrients: s.nutrients,
      servings: s.servings ?? [],
      defaultServingId: s.defaultServingId ?? null,
      density: s.density ?? null,
      license: s.license ?? null,
      attribution: s.attribution ?? null
    }
  }
}
