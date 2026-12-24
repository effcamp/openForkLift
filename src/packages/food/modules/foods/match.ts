// "2 eggs", "160 g rolled oats", "a banana": one line of text to a food from the catalogue with an
// amount that food understands. Shared by recipe links and "describe your meal". No AI involved:
// the same search people use, so results are as good (and as fast) as typing it in.
import { weighed } from '@forklift/core/food-volume'
import type { Db } from '@/db'
import { parseIngredientLine } from '@/lib/import/recipe'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { placeAmount } from './amount'
import { namedLike, sameNames } from './names'
import { foodDto, searchFoods, type SearchInput } from './service'
import { volumeWeightOf } from './volume'

// On a plate these are cooked; "150 g rice" in a described meal is never 150 g of dry rice.
const EATEN_COOKED = /\b(rice|reis|pasta|spaghetti|noodles?|nudeln|teigwaren|quinoa|couscous|bulgur|lentils?|linsen|beans|bohnen|potato(es)?|kartoffeln?|barley|millet)\b/i
const SAYS_RAW = /\b(raw|dry|dried|uncooked|roh|trocken|ungekocht)\b/i

/** `plate`: the line describes food as eaten (describe your meal), not a recipe ingredient. */
export async function matchLine(db: Db, userId: string, line: string, opts: { plate?: boolean } = {}) {
  const p = parseIngredientLine(line)
  // a name of the person's own is this food and no other, however it is eaten
  const said = [...(await namedLike(db, userId, p.food, line))].some(([, c]) => c.said)
  const find = async (q: string) => {
    if (q.length < 2 && !said) return undefined
    const { items, called } = await searchFoods(db, userId, { q, page: 1, pageSize: 1 } as SearchInput, line)
    return items[0] && { food: items[0], called: called.get(items[0].id)?.name ?? null }
  }
  const cookedFirst = opts.plate && !said && EATEN_COOKED.test(p.food) && !SAYS_RAW.test(line)
  const { food: found, called = null } = (cookedFirst ? await find(`${p.food} cooked`) : undefined) ?? (await find(p.food)) ?? {}
  // measured the way this person said, which the food in the answer says too: the app counts by it
  const hit = found && weighed(found, await volumeWeightOf(db, userId, found.id))
  const placed = hit ? placeAmount(basisFromSnapshot(snapshotFromFood(hit)), p) : null
  return {
    line,
    query: p.food,
    food: hit ? foodDto(hit) : null,
    amount: placed?.amount ?? null,
    unit: placed?.unit ?? 'g',
    // by which name of their own, and what else they call the same: it may be that one
    ...(hit && called ? { called, sameName: await sameNames(db, userId, hit.id, [called]) } : {}),
  }
}

// stands for a space that does not part two foods: a character no text has
const GLUE = '\uE000'
const SEPARATOR = /\n|;|,(?!\d)|\s+(?:and|und|with|mit|plus|et|avec|e|con|y|com|và|với|\+|&)\s+/i
/**
 * "2 eggs, a banana and 200 g skyr" -> ["2 eggs", "a banana", "200 g skyr"] (and the same words in other languages).
 * `names`: the person's own names for foods. One with such a word in it ("mac and cheese") stays whole.
 */
export function splitMeal(text: string, names: readonly string[] = []): string[] {
  const whole = names
    .filter((n) => SEPARATOR.test(n))
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  const kept = whole.length ? text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${whole.join('|')})(?![\\p{L}\\p{N}])`, 'giu'), (m) => m.replace(/\s+/g, GLUE)) : text
  return kept
    .split(SEPARATOR)
    .map((s) => s.replaceAll(GLUE, ' ').trim())
    .filter((s) => s.length >= 2)
    .slice(0, 20)
}
