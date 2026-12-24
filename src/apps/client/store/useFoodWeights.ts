// What a cup of a food weighs, as this person said it (lib/food-weights.ts): kept and sent as everything that
// is said once per food (perFood.ts). What is measured by it goes after it: an entry in cups waits until the
// server knows what a cup is (`weightsSent`, store/useFood.ts), or it would be refused.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { basisOf } from '../lib/food-amount.ts'
import { notServed } from '../lib/food-error.ts'
import {
  loadWeightWrites,
  measuredBy,
  saveWeightWrites,
  withWaiting,
  type Weights,
  type WeightWrite
} from '../lib/food-weights.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import type { Food, FoodVolumeWeight, NutritionBasis } from '@forklift/contract/food/types'
import { perFood } from './perFood.ts'

const SETTLED = 5 * 60_000
const list = trpc.food.volumeWeights.list
const said = perFood<WeightWrite, FoodVolumeWeight>({
  load: loadWeightWrites,
  save: saveWeightWrites,
  listKey: () => list.queryKey(),
  read: () => queryClient.query({ ...list.queryOptions(), staleTime: 0 }),
  send: ({ id: _, ...w }, how) => trpcClient.food.volumeWeights.set.mutate(w, how),
  item: ({ foodId, amount, unit, grams }) => (grams === null ? null : { foodId, amount, unit, grams }),
  changed: () => void queryClient.invalidateQueries(trpc.food.recipes.pathFilter())
})
export const useWeightsWaiting = said.useWaiting

/** What was said of every food. `served`: an older server keeps none, so nobody is asked. */
export function useFoodWeights(): { weights: Weights; served: boolean } {
  const q = useQuery(list.queryOptions(undefined, { staleTime: SETTLED, select: r => r.items }))
  const w = useWeightsWaiting(s => s.waiting)
  const weights = useMemo(() => withWaiting(q.data ?? [], w), [q.data, w])
  return { weights, served: !q.error || !notServed(q.error as { status?: number; code?: string }) }
}
/** The same outside a screen, as far as it was read. */
export const weightsNow = (): Weights =>
  withWaiting(queryClient.getQueryData(list.queryKey())?.items ?? [], said.waiting())
/** A catalogue food as this person measures it. */
export const basisNow = (f: Food): NutritionBasis => measuredBy(basisOf(f), weightsNow().get(f.id))

export const flushWeights = said.flush
/** Sends what was said before something that is measured by it. Whether the server knows all of it. */
export const weightsSent = said.sent
/** Whether something in this unit has to wait for an answer that is still on this phone. */
export const weightWaits = (foodId: string | null | undefined): boolean =>
  said.waiting().some(w => !foodId || w.foodId === foodId)
/** Says what this much of a food weighs, in place of what was said before. */
export const sayWeight = (foodId: string, w: Omit<WeightWrite, 'id' | 'foodId'>): void => said.say(foodId, w)
export const weightsMoved = said.moved
export const weightsGone = said.gone
