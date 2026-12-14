// The rules behind logging a meal or a day again (root docs/WAVE3.md step 3, area 2): when the
// day offers to repeat yesterday, what an empty meal offers from the day before, the days a meal
// can be copied to, and how a group of foods reads in one line. Pure, with tests beside them; the
// screen is views/Food.tsx.
import { shiftDay } from './food-day.ts'
import type { DiaryDay, DiaryMeal } from '../types/food.ts'

const hasFood = (d: DiaryDay) => d.meals.some(m => m.entries.length > 0)

/**
 * How many entries "Repeat yesterday" would copy: those of the day before, but only while this
 * day has no food yet (a copy on top of a logged day doubles it). 0 when there is nothing to offer.
 */
export function repeatCount(day: DiaryDay | null, before: DiaryDay | null): number {
  if (!day || !before || hasFood(day)) return 0
  return before.meals.reduce((n, m) => n + m.entries.length, 0)
}

/** The same meal the day before, when this one is still empty and that one is not. */
export function mealBefore(meal: DiaryMeal, before: DiaryDay | null): DiaryMeal | null {
  if (meal.entries.length) return null
  const m = before?.meals.find(x => x.id === meal.id)
  return m && m.entries.length ? m : null
}

/** "Eggs, Bananas +2": the first words of the first names, and how many more. */
export function shortNames(items: readonly { name: string }[], n = 2): string {
  const head = items
    .slice(0, n)
    .map(i => i.name.split(',')[0]!.trim())
    .join(', ')
  return items.length > n ? `${head} +${items.length - n}` : head
}

/** The days after `date` a meal can be copied to, one week of them. */
export function nextDays(date: string, n = 7): string[] {
  return Array.from({ length: n }, (_, i) => shiftDay(date, i + 1))
}
