// "2 eggs", "160 g rolled oats", "a banana": one line of text to a food from the catalogue with an
// amount that food understands. Shared by recipe links and "describe your meal". No AI involved:
// the same search people use, so results are as good (and as fast) as typing it in.
import { weighed } from '@forklift/core/food-volume'
import type { Db } from '@/db'
import { parseIngredientLine } from '@/lib/import/recipe'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { placeAmount } from './amount'
import { foodDto, searchFoods, type SearchInput } from './service'
import { volumeWeightOf } from './volume'

// On a plate these are cooked; "150 g rice" in a described meal is never 150 g of dry rice.
const EATEN_COOKED = /\b(rice|reis|pasta|spaghetti|noodles?|nudeln|teigwaren|quinoa|couscous|bulgur|lentils?|linsen|beans|bohnen|potato(es)?|kartoffeln?|barley|millet)\b/i
const SAYS_RAW = /\b(raw|dry|dried|uncooked|roh|trocken|ungekocht)\b/i

/** `plate`: the line describes food as eaten (describe your meal), not a recipe ingredient. */
export async function matchLine(db: Db, userId: string, line: string, opts: { plate?: boolean } = {}) {
  const p = parseIngredientLine(line)
  const find = async (q: string) => (q.length >= 2 ? (await searchFoods(db, userId, { q, page: 1, pageSize: 1 } as SearchInput)).items[0] : undefined)
  const cookedFirst = opts.plate && EATEN_COOKED.test(p.food) && !SAYS_RAW.test(line)
  const found = (cookedFirst ? await find(`${p.food} cooked`) : undefined) ?? (await find(p.food))
  // measured the way this person said, which the food in the answer says too: the app counts by it
  const hit = found && weighed(found, await volumeWeightOf(db, userId, found.id))
  const placed = hit ? placeAmount(basisFromSnapshot(snapshotFromFood(hit)), p) : null
  return { line, query: p.food, food: hit ? foodDto(hit) : null, amount: placed?.amount ?? null, unit: placed?.unit ?? 'g' }
}

/** "2 eggs, a banana and 200 g skyr" -> ["2 eggs", "a banana", "200 g skyr"] (and the same words in other languages). */
const SEPARATOR = /\n|;|,(?!\d)|\s+(?:and|und|with|mit|plus|et|avec|e|con|y|com|và|với|\+|&)\s+/i
export function splitMeal(text: string): string[] {
  return text
    .split(SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 20)
}
