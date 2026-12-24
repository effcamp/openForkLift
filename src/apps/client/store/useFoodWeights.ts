// Saying what a cup of a food weighs, over a poor connection too: the answer is on the waiting list
// (lib/food-weights.ts) before it is sent, counts on this phone at once, and leaves the list with the
// server's answer. What is measured by it goes after it: an entry in cups waits until the server knows
// what a cup is (`weightsSent`, store/useFood.ts), or it would be refused.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { basisOf } from '../lib/food-amount.ts'
import { notServed } from '../lib/food-error.ts'
import { isRefused } from '../lib/food-outbox.ts'
import { foodOwner, foodTurn, onFoodOwner, type Turn } from '../lib/food-waiting.ts'
import {
  enqueue,
  loadWeightWrites,
  measuredBy,
  saveWeightWrites,
  withWaiting,
  type Weights,
  type WeightWrite
} from '../lib/food-weights.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import type { Food, NutritionBasis } from '@forklift/contract/food/types'
import { useUI } from './useUI.ts'

/** One alone in its batch, as ALONE in lib/food-queries.ts, which reads this file. */
const ALONE = { context: { alone: true } }
const SETTLED = 5 * 60_000
type Failure = { status?: number; code?: string; message: string }

export const useWeightsWaiting = create<{ waiting: WeightWrite[] }>(() => ({ waiting: loadWeightWrites() }))
const waiting = () => useWeightsWaiting.getState().waiting
const setWaiting = (list: WeightWrite[]) => {
  saveWeightWrites(list)
  useWeightsWaiting.setState({ waiting: list })
}

const list = trpc.food.volumeWeights.list
/** What was said of every food. `served`: an older server keeps none, so nobody is asked. */
export function useFoodWeights(): { weights: Weights; served: boolean } {
  const q = useQuery(list.queryOptions(undefined, { staleTime: SETTLED, select: r => r.items }))
  const w = useWeightsWaiting(s => s.waiting)
  const weights = useMemo(() => withWaiting(q.data ?? [], w), [q.data, w])
  return { weights, served: !q.error || !notServed(q.error as Failure) }
}
/** The same outside a screen, as far as it was read. */
export const weightsNow = (): Weights => withWaiting(queryClient.getQueryData(list.queryKey())?.items ?? [], waiting())
/** A catalogue food as this person measures it. */
export const basisNow = (f: Food): NutritionBasis => measuredBy(basisOf(f), weightsNow().get(f.id))

// ---------------------------------------------------------------------- sending --

const drop = (w: WeightWrite, { whose }: Turn) => {
  const others = (all: WeightWrite[]) => all.filter(x => x.id !== w.id)
  if (whose === foodOwner()) setWaiting(others(waiting()))
  else saveWeightWrites(others(loadWeightWrites(whose)), whose)
}
let timer: ReturnType<typeof setTimeout> | null = null
function later() {
  timer ??= setTimeout(() => {
    timer = null
    void flushWeights()
  }, 30_000)
}
let flushing: Promise<void> | null = null
/** Sends what waits. One the server will never take goes, and the person hears why. */
export function flushWeights(): Promise<void> {
  flushing ??= (async () => {
    const turn = foodTurn()
    if (!turn) return
    for (;;) {
      const w = waiting()[0]
      if (!w || turn.signal.aborted) return
      const { id: _, ...said } = w
      try {
        await trpcClient.food.volumeWeights.set.mutate(said, { ...ALONE, signal: turn.signal })
      } catch (e) {
        if (!isRefused(e) && !notServed(e as Failure)) return later()
        useUI.getState().toast((e as Failure).message)
        drop(w, turn)
        continue
      }
      if (!turn.signal.aborted) {
        // the list has it before it is off this phone's, or the cup would be gone in between
        await queryClient.cancelQueries({ queryKey: list.queryKey() })
        queryClient.setQueryData(list.queryKey(), r => {
          const items = (r?.items ?? []).filter(x => x.foodId !== w.foodId)
          return r && { items: said.grams === null ? items : [...items, { ...said, grams: said.grams }] }
        })
        // not read yet, and the reading of it was just stopped
        if (!queryClient.getQueryData(list.queryKey()))
          await queryClient.query({ ...list.queryOptions(), staleTime: 0 }).catch(() => {})
        void queryClient.invalidateQueries(trpc.food.recipes.pathFilter())
      }
      drop(w, turn)
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}
/** Sends what was said before something that is measured by it. Whether the server knows all of it. */
export async function weightsSent(): Promise<boolean> {
  if (waiting().length) await flushWeights()
  // one that was running may have looked at the list before the last was on it
  if (waiting().length && !timer) await flushWeights()
  return !waiting().length
}
/** Whether something in this unit has to wait for an answer that is still on this phone. */
export const weightWaits = (foodId: string | null | undefined): boolean =>
  waiting().some(w => !foodId || w.foodId === foodId)

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
/** Says what this much of a food weighs, in place of what was said before. */
export function sayWeight(foodId: string, { amount, unit, grams }: Omit<WeightWrite, 'id' | 'foodId'>): void {
  setWaiting(enqueue(waiting(), { id: newId(), foodId, amount, unit, grams }))
  void weightsSent()
}
/**
 * What waits for one food is about another: a version of one's own took its place, or gave it back. As a new
 * write, since the old one may be on its way, and its answer would take this one off the list.
 */
export function weightsMoved(from: string, to: string): void {
  if (waiting().some(w => w.foodId === from))
    setWaiting(waiting().map(w => (w.foodId === from ? { ...w, id: newId(), foodId: to } : w)))
}
/** A food was deleted: what waits for it would be refused. */
export function weightsGone(foodId: string): void {
  if (waiting().some(w => w.foodId === foodId)) setWaiting(waiting().filter(w => w.foodId !== foodId))
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushWeights())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushWeights()
  })
}
queueMicrotask(() => void flushWeights())
onFoodOwner(() => {
  useWeightsWaiting.setState({ waiting: loadWeightWrites() })
  void Promise.resolve(flushing).then(flushWeights)
})
