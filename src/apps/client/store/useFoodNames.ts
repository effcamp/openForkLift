// A person's own names for foods (lib/food-names.ts): kept and sent as everything that is said once per food
// (perFood.ts). On this phone they count at once; the server's search knows them once they have arrived.
import { useMemo } from 'react'
import { NAMES_PER_FOOD } from '@forklift/core/food-names'
import { useQuery } from '@tanstack/react-query'
import { notServed } from '../lib/food-error.ts'
import {
  loadNameWrites,
  savedNames,
  saveNameWrites,
  withWaiting,
  type Names,
  type NameWrite
} from '../lib/food-names.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import type { FoodNames } from '@forklift/contract/food/types'
import { perFood } from './perFood.ts'

const SETTLED = 5 * 60_000
const list = trpc.food.foodNames.list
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
  },
  item: ({ foodId, names }, was) => (names.length ? { name: '', brand: null, ...was, foodId, names } : null),
  changed: () => {
    // the list again too: the food's real name is the server's to say
    void queryClient.invalidateQueries(trpc.food.foodNames.pathFilter())
    void queryClient.invalidateQueries(trpc.food.foods.search.pathFilter())
  }
})
export const useNamesWaiting = said.useWaiting

/**
 * The names of every food that has some. `served`: an older server keeps none, so there is no field for them.
 * `fresh`: to change them, asked again now: an assistant may have added one.
 */
export function useFoodNames(fresh = false): { names: Names; known: boolean; served: boolean } {
  const q = useQuery(list.queryOptions(undefined, { staleTime: fresh ? 0 : SETTLED, select: r => r.items }))
  const w = useNamesWaiting(s => s.waiting)
  const names = useMemo(() => withWaiting(q.data ?? [], w), [q.data, w])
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
