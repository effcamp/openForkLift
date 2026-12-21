// Reading a diary day back for the Food screen: the day's headline numbers against its targets,
// and stepping between days. Pure, so the rules have tests beside them.
import type { DayTargets, NutrientMap, NutrientTotals } from '@forklift/contract/food/types'
import { isSnack } from '@forklift/core/food-prefs'
import {
  MEAL_REMINDER_DELAY_MIN,
  REMINDER_MEALS,
  type FoodReminderSettings,
  type ReminderMeal
} from '@forklift/core/food-reminders'
import { isDay, type ClockTime } from '@forklift/core/time'

/** The four numbers the day view leads with, in this order. */
export const MACROS = ['energy', 'protein', 'carbohydrate', 'fat'] as const
export type Macro = (typeof MACROS)[number]

export interface MacroLine {
  code: Macro
  /** what was logged; null when no entry knew it */
  value: number | null
  /** some entries did not know it, so the real total is at least this ("≥ 1200") */
  atLeast: boolean
  target: number | null
  /** 0 to 1 of the target, capped; null without a target */
  share: number | null
  /** over the target */
  over: boolean
}

/** One line per macro: the total, whether it is a lower bound, and how far along the target it is. */
export function macroLines(t: NutrientTotals, targets: DayTargets | null): MacroLine[] {
  return MACROS.map(code => {
    const v = t.totals[code]
    const value = typeof v === 'number' ? v : null
    const target = targets && typeof targets[code] === 'number' && targets[code]! > 0 ? targets[code]! : null
    return {
      code,
      value,
      target,
      atLeast: value != null && t.flags[code] === 'partial',
      share: target != null ? Math.min(1, (value ?? 0) / target) : null,
      over: target != null && value != null && value > target
    }
  })
}

/** kcal for a list row: whole numbers; null when the entry does not know its energy. */
export const kcalOf = (n: NutrientMap): number | null => (typeof n.energy === 'number' ? Math.round(n.energy) : null)

/** A date from the address (?date=), or today when it is missing or not a real day. */
export function dayFrom(param: string | null | undefined, today: string): string {
  return param && isDay(param) ? param : today
}

/** What picking a meal by the clock goes by (lib/meal-clock.ts). */
export interface MealClock {
  day: string
  time: ClockTime
  reminders: FoodReminderSettings['meals']
}

const minutesOf = (clock: ClockTime): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
/** From when lunch and dinner are the meal to log. */
const FROM = { lunch: '12:00', dinner: '16:00' }

/**
 * From which minute of the day a main meal is the one to log. A reminder that is on only moves that when
 * the two disagree: a meal is on by the time it is usually eaten, half an hour before its reminder, and
 * the ones before it stay on for an hour after their own.
 */
function startOf(id: ReminderMeal, reminders: MealClock['reminders']): number {
  if (id === 'breakfast') return 0
  const own = reminders[id]
  const before = REMINDER_MEALS.slice(0, REMINDER_MEALS.indexOf(id)).map(m => reminders[m])
  const from = Math.max(minutesOf(FROM[id]), ...before.filter(m => m.on).map(m => minutesOf(m.time) + 60))
  return own.on ? Math.min(from, minutesOf(own.time) - MEAL_REMINDER_DELAY_MIN) : from
}

/**
 * The meal a food goes into: the one asked for when there is such a meal. Else today the clock says:
 * breakfast until 12:00, lunch until 16:00, then dinner, of those this diary has (a renamed one keeps
 * its id). Snacks and meals of your own have no time, and nor does another day: there it is the first.
 */
export function mealFor(
  meals: { id: string; name: string }[],
  asked: string | null | undefined,
  date: string,
  now: MealClock
): string {
  // until the day is read nobody knows its meals: the one asked for stands
  if (asked && (!meals.length || meals.some(m => m.id === asked))) return asked
  const main = REMINDER_MEALS.filter(id => !meals.length || meals.some(m => m.id === id))
  if (date === now.day && main.length)
    return main.filter(id => startOf(id, now.reminders) <= minutesOf(now.time)).at(-1) ?? (main[0] as string)
  return (meals.find(m => !isSnack(m)) ?? meals[0])?.id ?? 'breakfast'
}
