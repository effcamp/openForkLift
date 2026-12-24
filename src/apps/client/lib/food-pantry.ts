// The pantry (docs/design/PANTRY.md): what is at home, as the server has it (`food.pantry.list`), and
// what was put in or taken out on this phone and has not reached the server yet. A write waits here by
// the product it is about: the last thing said about it is what holds, and saying it twice changes
// nothing on the server, so sending it again is always safe. Pure; the sending is in
// store/usePantry.ts.
import * as z from 'zod/mini'
import { canonicalBarcode } from './food-barcode.ts'
import { calledLike, type Names } from './food-names.ts'
import { foodOwner, loadList, saveList } from './food-waiting.ts'
import type { Food, PantryItem } from '@forklift/contract/food/types'

/** What a write is about: a food, or whatever has a barcode. */
export type PantryWhat = { food: Food } | { barcode: string }

export interface PantryWrite {
  /** its own, so that an answer never settles a later write about the same product */
  id: string
  /** `take`: used up, kept further down. `forget`: off the list. */
  op: 'put' | 'take' | 'forget'
  foodId?: string
  /** in its one spelling (lib/food-barcode.ts) */
  barcode?: string
  /** the food, to show it while this waits */
  food?: Food
  at: number
  /** It was sent and did not arrive. */
  waits?: true
}

/** A row of the pantry. `waiting`: the server does not have it yet. */
export type PantryRow = PantryItem & { waiting?: true }

/** The product a write is about, as one word: writes of one product go one after the other. */
export const keyOf = (w: Pick<PantryWrite, 'foodId' | 'barcode'>): string =>
  w.foodId ? 'food:' + w.foodId : 'code:' + (w.barcode ?? '')

export function writeOf(op: PantryWrite['op'], what: PantryWhat, id: string, at = Date.now()): PantryWrite {
  return 'food' in what
    ? { id, op, foodId: what.food.id, food: what.food, at }
    : { id, op, barcode: canonicalBarcode(what.barcode) ?? what.barcode, at }
}

/**
 * The waiting list with one more: it takes the place of an earlier one about the same product. Used up
 * comes after a put that still waits, not instead of it: the server can only keep what it has heard of.
 */
export const enqueue = (list: PantryWrite[], w: PantryWrite): PantryWrite[] => [
  ...list.filter(x => keyOf(x) !== keyOf(w) || (w.op === 'take' && x.op === 'put')),
  w
]
/** An earlier write about the same product has to arrive first. */
export const isBehind = (list: PantryWrite[], w: PantryWrite): boolean =>
  list.findIndex(x => keyOf(x) === keyOf(w)) < list.findIndex(x => x.id === w.id)

const codeOf = (i: PantryItem): (string | null)[] =>
  [i.barcode, i.food?.barcode].map(c => (c ? (canonicalBarcode(c) ?? c) : null))
/** A barcode nobody knew is the food that has it. */
const isAbout = (i: PantryItem, w: PantryWrite): boolean => {
  if (!w.foodId) return codeOf(i).includes(w.barcode ?? '')
  if (i.food) return i.food.id === w.foodId
  const code = w.food?.barcode
  return !!code && codeOf(i).includes(canonicalBarcode(code) ?? code)
}

/** The pantry once a write is done, as the server will list it: at home, newest first, then used up. */
export function applied(items: readonly PantryRow[], w: PantryWrite): PantryRow[] {
  const it = items.find(i => isAbout(i, w))
  const others = items.filter(i => i !== it)
  if (w.op === 'forget') return others
  const at = new Date(w.at).toISOString()
  if (w.op === 'take') {
    if (!it || it.usedUpAt) return [...items]
    const home = others.filter(i => !i.usedUpAt)
    return [...home, { ...it, usedUpAt: at }, ...others.filter(i => i.usedUpAt)]
  }
  const waiting = w.waits ? { waiting: true as const } : {}
  if (it && !it.usedUpAt) return items.map(i => (i === it ? { ...it, food: it.food ?? w.food ?? null } : i))
  if (it) return [{ ...it, usedUpAt: null, addedAt: at, food: it.food ?? w.food ?? null, ...waiting }, ...others]
  const made: PantryRow = {
    id: 'waiting:' + w.id,
    barcode: w.barcode ?? w.food?.barcode ?? null,
    addedAt: at,
    usedUpAt: null,
    food: w.food ?? null,
    ...waiting
  }
  return [made, ...others]
}

/** The server's list with everything that is on its way on top. */
export const withWaiting = (items: readonly PantryItem[], waiting: readonly PantryWrite[]): PantryRow[] =>
  waiting.reduce<PantryRow[]>(applied, [...items])

export interface Pantry {
  /** scanned, and nobody knows what it is yet */
  unknown: PantryRow[]
  home: (PantryRow & { food: Food })[]
  used: (PantryRow & { food: Food })[]
}
const known = (i: PantryRow): i is PantryRow & { food: Food } => !!i.food
/** Its three parts, in the order the screen has them. A used-up barcode without a food says nothing. */
export const partsOf = (rows: readonly PantryRow[]): Pantry => ({
  unknown: rows.filter(i => !i.food && !i.usedUpAt),
  home: rows.filter(known).filter(i => !i.usedUpAt),
  used: rows.filter(known).filter(i => i.usedUpAt)
})

/** How the pantry has a product: at home, used up, or not at all. */
export function placeOf(rows: readonly PantryRow[], what: PantryWhat): 'home' | 'usedUp' | null {
  const it = rows.find(i => isAbout(i, writeOf('put', what, '')))
  return it ? (it.usedUpAt ? 'usedUp' : 'home') : null
}

/** The food it has for a product. */
export const foodOf = (rows: readonly PantryRow[], what: PantryWhat): Food | null =>
  rows.find(i => isAbout(i, writeOf('put', what, '')))?.food ?? null

/** What of it a search finds: by this person's own names for it first, then by name and brand, every word somewhere in them. */
export function inPantryLike(rows: readonly (PantryRow & { food: Food })[], q: string, names: Names): Food[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const foods = rows.map(r => r.food)
  const called = calledLike(foods, names, q)
  const others = foods.filter(f => {
    const text = `${f.name} ${f.brand ?? ''}`.toLowerCase()
    return words.every(w => text.includes(w)) && !called.some(c => c.id === f.id)
  })
  return [...called, ...others]
}

const shape = z.looseObject({
  id: z.string(),
  op: z.enum(['put', 'take', 'forget']),
  foodId: z.optional(z.string()),
  barcode: z.optional(z.string()),
  food: z.optional(
    z.looseObject({ id: z.string(), name: z.string(), basisUnit: z.string(), nutrients: z.looseObject({}) })
  ),
  at: z.number()
})
export const loadWaiting = (whose = foodOwner()): PantryWrite[] =>
  loadList('pantry', whose, x => z.safeParse(shape, x).success)
export const saveWaiting = (list: PantryWrite[], whose?: string): void => saveList('pantry', list, whose)
