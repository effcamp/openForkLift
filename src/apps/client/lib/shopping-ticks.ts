// What is ticked off on the shopping list, on this phone: each line with the day it was ticked, how much of it
// was bought and the last day the list then covered. A tick holds until that last day has come, when none of
// what was bought for is on the list any more, or until the line grows: then what is missing is open, and
// after the day it was ticked the whole line, as some of what was bought may be eaten.
import * as z from 'zod/mini'
import type { ShoppingItem } from '@forklift/contract/food/types'
import { shoppingKey } from './food-plan.ts'
import { readStored } from './stored.ts'

const KEY = 'forklift.food.shopping'
const Tick = z.object({ on: z.string(), to: z.string(), quantity: z.nullable(z.number()), times: z.number() })
// an earlier version kept the day alone: such a tick holds whatever the amount
const Ticks = z.record(z.string(), z.union([z.string(), Tick]))
export type Ticks = z.infer<typeof Ticks>

/** The lines ticked (lib/food-plan.ts shoppingKey) that still hold today. */
export const readTicks = (today: string): Ticks =>
  Object.fromEntries(
    Object.entries(readStored(Ticks, KEY) ?? {}).filter(([, k]) => (typeof k === 'string' ? k : k.to) > today)
  )

/** What of a line is still to buy: all of it, what it grew by since it was ticked today, or null for nothing. */
export function toBuy(
  ticks: Ticks,
  i: ShoppingItem,
  items: readonly ShoppingItem[],
  today: string
): ShoppingItem | null {
  const had = ticks[shoppingKey(i)]
  if (had === undefined) return i
  if (typeof had === 'string') return null
  const all = totalOf(i, items)
  const [now, then] = all.quantity === null ? [all.times, had.times] : [all.quantity, had.quantity ?? 0]
  if (now <= then) return null
  // two foods of one name are ticked as one, and nobody can say which of them grew
  if (all.lines > 1 || had.on !== today) return i
  return all.quantity === null ? { ...i, times: now - then } : { ...i, quantity: now - then }
}

/** Ticks a line on a list that runs to `to`, or takes its tick off, and keeps that. */
export function tick(ticks: Ticks, i: ShoppingItem, items: readonly ShoppingItem[], today: string, to: string): Ticks {
  const { [shoppingKey(i)]: _was, ...rest } = ticks
  const { quantity, times } = totalOf(i, items)
  const next = toBuy(ticks, i, items, today) ? { ...rest, [shoppingKey(i)]: { on: today, to, quantity, times } } : rest
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage full or blocked: they hold while the page is open
  }
  return next
}

/** How much there is on the lines that are ticked as one. */
function totalOf(i: ShoppingItem, items: readonly ShoppingItem[]) {
  const same = items.filter(x => shoppingKey(x) === shoppingKey(i))
  return {
    lines: same.length,
    quantity: i.quantity === null ? null : same.reduce((n, x) => n + (x.quantity ?? 0), 0),
    times: same.reduce((n, x) => n + x.times, 0)
  }
}
