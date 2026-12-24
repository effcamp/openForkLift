// "1/2 cup is 87 g": what this person said a volume of a food weighs (docs/design/FOOD_DETAILS.md), as the
// server has it (`food.volumeWeights.list`) with what was said on this phone and has not reached it yet
// on top. Saying it twice changes nothing on the server, so sending one again is always safe. The sum is
// core's (food-volume.ts), which the server goes by too. Pure; the sending is in store/useFoodWeights.ts.
import * as z from 'zod/mini'
import { weighed, type VolumeWeight } from '@forklift/core/food-volume'
import { VOLUME_UNITS } from '@forklift/core/water'
import { foodOwner, loadList, saveList } from './food-waiting.ts'
import type { FoodVolumeWeight, NutritionBasis } from '@forklift/contract/food/types'

export type { VolumeWeight }

export interface WeightWrite {
  /** its own, so that an answer never settles a later one */
  id: string
  foodId: string
  amount: number
  unit: FoodVolumeWeight['unit']
  /** null: forgotten */
  grams: number | null
}
export type Weights = ReadonlyMap<string, VolumeWeight>

/** The last thing said of a food is what holds. */
export const enqueue = (list: WeightWrite[], w: WeightWrite): WeightWrite[] => [
  ...list.filter(x => x.foodId !== w.foodId),
  w
]

export function withWaiting(items: readonly FoodVolumeWeight[], waiting: readonly WeightWrite[]): Weights {
  const by = new Map<string, VolumeWeight>(items.map(({ foodId, ...w }) => [foodId, w]))
  for (const { foodId, amount, unit, grams } of waiting)
    if (grams === null) by.delete(foodId)
    else by.set(foodId, { amount, unit, grams })
  return by
}

/**
 * What a food is measured by, with what was said of it. A food goes by the last answer. Something logged or
 * saved before (`kept`) has its own copy of the numbers, and only what is missing there is filled in.
 */
export function measuredBy(b: NutritionBasis, said: VolumeWeight | undefined, kept = false): NutritionBasis {
  return kept && b.density ? b : weighed(b, said)
}

const shape = z.object({
  id: z.string(),
  foodId: z.string(),
  amount: z.number(),
  unit: z.enum(Object.keys(VOLUME_UNITS) as [FoodVolumeWeight['unit']]),
  grams: z.nullable(z.number())
})
export const loadWeightWrites = (whose = foodOwner()): WeightWrite[] =>
  loadList('weights', whose, x => z.safeParse(shape, x).success)
export const saveWeightWrites = (list: WeightWrite[], whose?: string): void => saveList('weights', list, whose)
