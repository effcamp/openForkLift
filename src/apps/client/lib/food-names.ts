// What this person calls a food besides its real name (docs/design/FOOD_DETAILS.md), as the server has it
// (`food.foodNames.list`) with what was typed on this phone and has not reached it yet on top. A search on the
// server finds foods by them; what is on this phone is found here, by the same rule (core's food-names.ts).
// Pure; the sending is in store/useFoodNames.ts.
import * as z from 'zod/mini'
import { calledBy, hasRest, nameKey, NAME_LENGTH, NAMES_PER_FOOD, tidyNames } from '@forklift/core/food-names'
import { t } from '@forklift/core/i18n'
import { foodOwner, loadList, saveList } from './food-waiting.ts'
import type { Food, FoodNames, SameName } from '@forklift/contract/food/types'

export interface NameWrite {
  /** its own, so that an answer never settles a later one */
  id: string
  foodId: string
  /** all of them; none takes them away */
  names: string[]
  /** those that were there to see when these were typed: one the server has besides them came since, and stays */
  seen: string[]
}
/** `name`: the food's real one, '' where only this phone knows of the names yet. */
export type Names = ReadonlyMap<string, Omit<FoodNames, 'foodId'>>

export function withWaiting(items: readonly FoodNames[], waiting: readonly NameWrite[]): Names {
  const by = new Map(items.map(({ foodId, ...n }) => [foodId, n]))
  for (const { foodId, names } of waiting)
    if (names.length) by.set(foodId, { name: '', brand: null, ...by.get(foodId), names })
    else by.delete(foodId)
  return by
}

/** What was typed in the one field: names with commas between. `problem`: why it can't be kept as it is. */
export function namesTyped(text: string): { names: string[]; problem: string | null } {
  const names = tidyNames(text.split(/[,;\n]/))
  const problem =
    names.length > NAMES_PER_FOOD
      ? t('Up to {0} names.', NAMES_PER_FOOD)
      : names.some(n => n.length > NAME_LENGTH)
        ? t('A name can have up to {0} letters.', NAME_LENGTH)
        : null
  return { names, problem }
}

/**
 * What a save keeps when the names changed elsewhere while these were typed (an assistant, another phone): what is
 * typed, and what came since. `before`: the names as they were when the typing began.
 */
export function savedNames(typed: readonly string[], before: readonly string[], now: readonly string[]): string[] {
  const seen = new Set([...typed, ...before].map(nameKey))
  return [...typed, ...now.filter(n => !seen.has(nameKey(n)))]
}

/** Other foods of these words that this person calls the same as the one that was taken. */
export const sameNameText = (same: readonly SameName[] | undefined): string | null =>
  same?.length ? t('You call {0} that too', [...new Set(same.map(f => f.name))].join(', ')) : null

/** The foods a search says by a name of one's own, best first, each with that name. */
export function calledLike(foods: readonly Food[], names: Names, q: string): Food[] {
  const found = foods.flatMap(f => {
    const c = calledBy(names.get(f.id)?.names ?? [], q)
    return c && hasRest(c, `${f.name} ${f.brand ?? ''}`) ? [{ f: { ...f, called: c.name }, rank: c.rank }] : []
  })
  return found.sort((a, b) => b.rank - a.rank).map(x => x.f)
}

/** The real names of the other foods with one of these names. */
export function alsoCalled(names: Names, foodId: string, own: readonly string[]): { called: string; name: string }[] {
  const keys = new Set(own.map(nameKey))
  return [...names].flatMap(([id, o]) => {
    const called = id === foodId || !o.name ? undefined : o.names.find(n => keys.has(nameKey(n)))
    return called ? [{ called, name: o.name }] : []
  })
}

/** Why a food came up that is called something else: first in its second line. */
export const calledText = (f: Food): string | null =>
  f.called && nameKey(f.called) !== nameKey(f.name) ? t('You call it “{0}”', f.called) : null

const shape = z.object({ id: z.string(), foodId: z.string(), names: z.array(z.string()), seen: z.array(z.string()) })
export const loadNameWrites = (whose = foodOwner()): NameWrite[] =>
  loadList('names', whose, x => z.safeParse(shape, x).success)
export const saveNameWrites = (list: NameWrite[], whose?: string): void => saveList('names', list, whose)
