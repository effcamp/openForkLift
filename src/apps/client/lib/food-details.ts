// A food's note and pictures (docs/design/FOOD_DETAILS.md) as the server has them (`food.foods.details`),
// with what was written on this phone and has not reached it yet on top. A write waits here in the order
// it was made; saying the same thing twice changes nothing on the server, so sending one again is always
// safe. Pure; the sending is in store/useFoodDetails.ts.
import * as z from 'zod/mini'
import { readStored } from './stored.ts'
import type { FoodDetails, FoodPicture } from '@forklift/contract/food/types'

export const PICTURES_PER_FOOD = 8

type What = { op: 'note'; note: string } | { op: 'add'; picture: FoodPicture } | { op: 'remove'; hash: string }
export type DetailWrite = What & {
  /** its own, so that an answer never settles a later write */
  id: string
  foodId: string
}
/** What a screen shows. `waiting`: the server does not have it yet. */
export type ShownPicture = FoodPicture & { waiting?: true }
export type ShownDetails = Omit<FoodDetails, 'pictures'> & { pictures: ShownPicture[] }

export const NO_DETAILS: FoodDetails = { note: null, pictures: [] }

/** The list with one more. A note takes the place of one that still waits, a picture taken off that of its adding. */
export const enqueue = (list: DetailWrite[], w: DetailWrite): DetailWrite[] => [
  ...list.filter(
    x =>
      x.foodId !== w.foodId ||
      !((w.op === 'note' && x.op === 'note') || (w.op === 'remove' && x.op === 'add' && x.picture.hash === w.hash))
  ),
  w
]

export const withWaiting = (d: FoodDetails, foodId: string, waiting: readonly DetailWrite[]): ShownDetails =>
  waiting.reduce<ShownDetails>((now, w) => {
    if (w.foodId !== foodId) return now
    if (w.op === 'note') return { ...now, note: w.note.trim() || null }
    if (w.op === 'remove') return { ...now, pictures: now.pictures.filter(p => p.hash !== w.hash) }
    if (now.pictures.some(p => p.hash === w.picture.hash)) return now
    return { ...now, pictures: [...now.pictures, { ...w.picture, waiting: true }] }
  }, d)

const KEY = 'forklift_food_details'
const file = { hash: z.string(), mime: z.string(), size: z.number(), width: z.number(), height: z.number() }
const own = { id: z.string(), foodId: z.string() }
const shape = z.array(
  z.discriminatedUnion('op', [
    z.object({ ...own, op: z.literal('note'), note: z.string() }),
    z.object({ ...own, op: z.literal('add'), picture: z.object({ ...file, poster: z.nullable(z.object(file)) }) }),
    z.object({ ...own, op: z.literal('remove'), hash: z.string() })
  ])
)
export const loadDetailWrites = (): DetailWrite[] => readStored(shape, KEY) ?? []
export function saveDetailWrites(list: DetailWrite[]): void {
  try {
    if (list.length) globalThis.localStorage?.setItem(KEY, JSON.stringify(list))
    else globalThis.localStorage?.removeItem(KEY)
  } catch {
    /* private mode: it waits in memory only */
  }
}
