// Plan ahead, ported from nutrition: days up to a week ahead
// are logged as planned, the shopping list adds them up, and the meal plan puts saved meals on
// certain weekdays ("oats for breakfast, Monday to Friday", nutrition's lib/mealPlan.ts), each
// waiting in its meal until it is eaten. Pure, with tests beside them; the screens are
// views/Food.tsx, FoodShopping.tsx and FoodMealPlan.tsx.
import type { MealPlanItem, ShoppingItem } from '@forklift/contract/food/types'
import { FL_OZ_ML, OZ_G, type UnitSystem } from '@forklift/core/food-prefs'
import { addDays, weekdayOf } from '@forklift/core/time'

export type { MealPlanItem, ShoppingItem }

/** How far ahead the diary goes: today and a week of planned days. */
export const PLAN_DAYS = 7

/** The last day that can be planned. */
export const lastPlanDay = (today: string): string => addDays(today, PLAN_DAYS)

/** The day to show: one further ahead than a week lands on today. */
export const withinPlan = (date: string, today: string): string => (date > lastPlanDay(today) ? today : date)

/** The days the shopping list adds up: tomorrow and the `days` after, never past the plan. */
export function shoppingRange(today: string, days: number): { from: string; to: string } {
  return { from: addDays(today, 1), to: addDays(today, Math.min(PLAN_DAYS, days)) }
}

/**
 * "350 g", "1.2 kg", "2 l"; with imperial amounts "12.3 oz", "2.6 lb", "59 fl oz". An entry without a
 * weight (a quick entry) says how often it is planned: "2 ×".
 */
export function shoppingAmount(
  i: ShoppingItem,
  fmt: (n: number) => string = String,
  system: UnitSystem = 'metric'
): string {
  if (i.quantity === null || !i.unit) return `${fmt(i.times)} ×`
  if (system === 'imperial') {
    if (i.unit === 'ml') return `${fmt(Math.round(i.quantity / FL_OZ_ML))} fl oz`
    const oz = i.quantity / OZ_G
    return oz >= 16 ? `${fmt(Math.round(oz / 1.6) / 10)} lb` : `${fmt(Math.round(oz * 10) / 10)} oz`
  }
  if (i.quantity >= 1000) return `${fmt(Math.round(i.quantity / 100) / 10)} ${i.unit === 'g' ? 'kg' : 'l'}`
  return `${fmt(Math.round(i.quantity))} ${i.unit}`
}

/** The list as text for a note: one "- name: amount" line each. */
export const shoppingText = (
  items: ShoppingItem[],
  fmt?: (n: number) => string,
  system: UnitSystem = 'metric'
): string => items.map(i => `- ${i.name}: ${shoppingAmount(i, fmt, system)}`).join('\n')

/** A line of the list, the same whatever its amount: what ticking it off remembers. */
export const shoppingKey = (i: ShoppingItem): string => `${i.name}|${i.unit ?? ''}`

// -------------------------------------------------------------------- meal plan --
// Days are 0 = Sunday to 6 = Saturday, like Date.getUTCDay and the day targets.

/** The most lines a plan keeps (nutrition's MAX_PLAN). */
export const MAX_PLAN = 40

/**
 * What the plan still puts on this date, in plan order. Nothing once the day is over (#332): what
 * was not eaten then is no longer waiting. `today` is this device's day.
 */
export function plannedOn(plan: MealPlanItem[] | null | undefined, date: string, today: string): MealPlanItem[] {
  if (date < today) return []
  const d = weekdayOf(date)
  return (plan ?? []).filter(p => p.days.includes(d) && !p.skip?.includes(date))
}

/** The plan with one line skipped on a date, or back on it. Skips of days gone by are dropped. */
export function skipOn(
  plan: MealPlanItem[],
  id: string,
  date: string,
  skipped: boolean,
  today: string
): MealPlanItem[] {
  return plan.map(({ skip = [], ...p }) => {
    const left = skip.filter(d => d >= today && !(p.id === id && d === date))
    if (skipped && p.id === id) left.push(date)
    return left.length ? { ...p, skip: left.sort() } : p
  })
}

/**
 * Where the plan's lines go when meals leave the diary: by the meal taken out, the one its lines move
 * to, or null for out of the plan. One that moved to a meal taken out later moves on from there.
 */
export type PlanMoves = Record<string, string | null>

/** The meal a line planned in `slot` ends in, or null when it leaves the plan. */
export function movedTo(moves: PlanMoves, slot: string): string | null {
  let at: string | null = slot
  while (at !== null && moves[at] !== undefined) at = moves[at] ?? null
  return at
}

export const movePlan = (plan: MealPlanItem[], moves: PlanMoves): MealPlanItem[] =>
  plan.flatMap(p => {
    const slot = movedTo(moves, p.slot)
    return slot === null ? [] : [{ ...p, slot }]
  })

/** Logged already: an entry from that saved meal sits in that meal on that day. */
export const isLogged = (
  item: Pick<MealPlanItem, 'mealId' | 'slot'>,
  entries: { savedMealId?: string | null; mealSlot: string }[]
): boolean => entries.some(e => e.savedMealId === item.mealId && e.mealSlot === item.slot)

/** A new line's id: what the server takes (1 to 12 of a-z and 0-9). */
export const newPlanId = (): string => Math.random().toString(36).slice(2, 10) || 'p'

/** Turns a weekday on or off; the last one stays (a line needs a day). */
export function toggleDay(days: number[], d: number): number[] {
  if (days.includes(d)) return days.length > 1 ? days.filter(x => x !== d) : days
  return [...days, d].sort((a, b) => a - b)
}

/** The same weekdays, in any order. */
export const sameDays = (a: number[], b: number[]): boolean => a.length === b.length && a.every(d => b.includes(d))
