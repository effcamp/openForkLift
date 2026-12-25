// A person's own names for foods (lib/food-names.ts): kept and sent as everything that is said once per food
// (perFood.ts). On this phone they count at once; the server's search knows them once they have arrived.
// A screen that shows foods asks for them (useFoodNames), beside what else it asks; what it is made of, sheets and
// messages only read what is here (useShownNames, namesNow), so a name never costs a request of its own.
import { useMemo } from 'react'
import { NAMES_PER_FOOD } from '@forklift/core/food-names'
import { useQuery } from '@tanstack/react-query'
import { notServed } from '../lib/food-error.ts'
import {
  keepNames,
  keptNames,
  loadNameWrites,
  savedNames,
  saveNameWrites,
  withWaiting,
  type Names,
  type NameWrite
} from '../lib/food-names.ts'
import { foodTurn, useFoodWaiting } from '../lib/food-waiting.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import type { FoodNames } from '@forklift/contract/food/types'
import { perFood } from './perFood.ts'

const SETTLED = 5 * 60_000
const list = trpc.food.foodNames.list
const named = ({ foodId, names }: Pick<NameWrite, 'foodId' | 'names'>, was: FoodNames | undefined) =>
  names.length ? { name: '', brand: null, ...was, foodId, names } : null
const said = perFood<NameWrite, FoodNames>({
  load: loadNameWrites,
  save: saveNameWrites,
  listKey: () => list.queryKey(),
  read: () => queryClient.query({ ...list.queryOptions(), staleTime: 0 }),
  // The server takes the whole list, and this phone's may be old: saved before it had asked again, or without a
  // connection. So it is read once more, and a name that came since (an assistant's) stays.
  send: async ({ foodId, names, seen }, how) => {
    const { items } = await trpcClient.food.foodNames.list.query(undefined, how)
    const now = items.find(f => f.foodId === foodId)?.names ?? []
    const all = names.concat(savedNames(names, seen, now).slice(names.length, NAMES_PER_FOOD))
    await trpcClient.food.foodNames.set.mutate({ foodId, names: all }, how)
    // the kept copy too: until the list is read again, this is no longer waiting and would show the old name
    if (how.signal.aborted) return
    const item = named(
      { foodId, names: all },
      keptNames().find(f => f.foodId === foodId)
    )
    keepNames([...keptNames().filter(f => f.foodId !== foodId), ...(item ? [item] : [])])
  },
  item: named,
  changed: () => {
    // the list again too: the food's real name is the server's to say
    void queryClient.invalidateQueries(trpc.food.foodNames.pathFilter())
    void queryClient.invalidateQueries(trpc.food.foods.search.pathFilter())
  }
})
export const useNamesWaiting = said.useWaiting

// Each answer is kept for the next start. Not while somebody signs in: it may be the last account's.
const LIST = list.pathKey()[0].join('.')
queryClient.getQueryCache().subscribe(e => {
  if (e.type !== 'updated' || e.action.type !== 'success' || !foodTurn()) return
  const [path] = e.query.queryKey as [unknown]
  if (Array.isArray(path) && path.join('.') === LIST) keepNames((e.query.state.data as { items: FoodNames[] }).items)
})

let last: { items: readonly FoodNames[]; waiting: readonly NameWrite[]; names: Names } | null = null
/** One map for every screen, until a name changes: rows that go by it are not drawn again for nothing. */
function namesOf(items: readonly FoodNames[], waiting: readonly NameWrite[]): Names {
  if (last?.items !== items || last.waiting !== waiting) last = { items, waiting, names: withWaiting(items, waiting) }
  return last.names
}
function useNamesOf(items: FoodNames[] | undefined): Names {
  const whose = useFoodWaiting(s => s.whose)
  const waiting = useNamesWaiting(s => s.waiting)
  return useMemo(() => namesOf(items ?? keptNames(whose), waiting), [items, whose, waiting])
}

/** What this person calls their foods, as this phone knows it. Asks for nothing. */
export const useShownNames = (): Names =>
  useNamesOf(useQuery(list.queryOptions(undefined, { enabled: false, select: r => r.items })).data)
/** The same outside a screen: for a message, and for what a tap opens. */
export const namesNow = (): Names =>
  namesOf(queryClient.getQueryData(list.queryKey())?.items ?? keptNames(), said.waiting())

/**
 * The same, asked for: for the screen itself. `served`: an older server keeps none, so there is no field for them.
 * `fresh`: to change them, asked again now: an assistant may have added one.
 */
export function useFoodNames(fresh = false): { names: Names; known: boolean; served: boolean } {
  const q = useQuery(list.queryOptions(undefined, { staleTime: fresh ? 0 : SETTLED, select: r => r.items }))
  const names = useNamesOf(q.data)
  return { names, known: !!q.data, served: !q.error || !notServed(q.error as { status?: number; code?: string }) }
}

export const flushNames = said.flush
/** `seen`: the names that showed when these were typed; what is not among `names` any more was taken away. */
export function nameFood(foodId: string, names: string[], seen: readonly string[]): void {
  // one that still waits is replaced, and what it took away stays so
  const before = said.waiting().find(w => w.foodId === foodId)
  said.say(foodId, { names, seen: [...new Set([...seen, ...(before?.seen ?? [])])] })
}
export const namesMoved = said.moved
export const namesGone = said.gone
