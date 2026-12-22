// What is ticked off on the shopping list, on this phone: each line with the last day the list then
// covered. A tick holds until that day has come, when none of what was bought for is on the list any more.
import * as z from 'zod/mini'
import { readStored } from './stored.ts'

const KEY = 'forklift.food.shopping'
const Ticks = z.record(z.string(), z.string())
export type Ticks = Record<string, string>

/** The lines ticked (lib/food-plan.ts shoppingKey) that still hold today. */
export const readTicks = (today: string): Ticks =>
  Object.fromEntries(Object.entries(readStored(Ticks, KEY) ?? {}).filter(([, to]) => to > today))

/** Ticks a line on a list that runs to `to`, or takes its tick off, and keeps that. */
export function tick(ticks: Ticks, line: string, to: string): Ticks {
  const { [line]: was, ...rest } = ticks
  const next = was === undefined ? { ...rest, [line]: to } : rest
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage full or blocked: they hold while the page is open
  }
  return next
}
