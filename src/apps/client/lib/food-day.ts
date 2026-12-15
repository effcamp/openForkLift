// Reading a diary day back for the Food screen: the day's headline numbers against its targets,
// and stepping between days. Pure, so the rules have tests beside them.
import type { DayTargets, NutrientMap, NutrientTotals } from '@forklift/contract/food/types'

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

/** The calendar day `days` away from an ISO date. Noon, so a clock change never skips or repeats a day. */
export function shiftDay(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** A date from the address (?date=), or today when it is missing or not a real day. */
export function dayFrom(param: string | null | undefined, today: string): string {
  if (!param || !/^\d{4}-\d{2}-\d{2}$/.test(param)) return today
  const d = new Date(param + 'T12:00:00Z')
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== param ? today : param
}

/**
 * The meal a food goes into: the one asked for when there is such a meal, else the one the hour
 * suggests (breakfast until 11, lunch until 15, dinner from 17 to 21, snacks in between and late),
 * else the first.
 */
export function mealFor(meals: { id: string }[], asked: string | null | undefined, hour: number): string {
  if (asked && meals.some(m => m.id === asked)) return asked
  const want = hour < 11 ? 'breakfast' : hour < 15 ? 'lunch' : hour >= 17 && hour < 21 ? 'dinner' : 'snacks'
  return meals.some(m => m.id === want) ? want : (meals[0]?.id ?? want)
}
