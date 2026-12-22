// The amount of a line ("2 cups", "3", "a handful") in something its food can be measured in. What cannot be
// placed stays without an amount, for the person to fill in: a guess would be logged as if it were known.
import { resolveToBasis, type NutritionBasis, type Serving } from '@/lib/nutrients/calc'
import { isVolumeUnit, VOLUME_UNITS } from '@/lib/nutrients/units'
import { parseIngredientLine, type ParsedLine } from '@/lib/import/recipe'

export interface Placed {
  amount: number
  unit: string
}

// Portions that say what is usual, not how big one is.
const NOT_ONE = /reference serving|guideline amount/i
// A part of one: "1 onion" is not a slice of it. It counts when the line says so ("3 onion rings").
const PART = /\b(slice|ring|piece|drop|leaf|wedge|strip|cube|sprig|stick|segment|chunk|dash|pinch|handful)s?\b/i

const fits = (food: NutritionBasis, { amount, unit }: Placed): boolean => {
  try {
    resolveToBasis(food, { amount, unit })
    return true
  } catch {
    return false
  }
}

/** How many of what a portion's name says: "250 ml chopped" is 250 ml, "10 rings" 10, "bar" 1. */
const named = (s: Serving) => {
  // read as a line, with something for the unit to be of
  const { amount, unit } = parseIngredientLine(`${s.label.replace(/[,(].*$/, '')} food`)
  return { s, count: amount || 1, unit }
}

const ofPortion = (amount: number, p: { s: Serving; count: number }): Placed => ({
  amount: Math.round((amount / p.count) * 100) / 100,
  unit: `serving:${p.s.id}`,
})

// A cup or a spoon of a food whose density is not known, by a portion that is one: "1 tsp, whole", "250 ml chopped".
function byVolume(food: NutritionBasis, { amount, unit, line }: { amount: number; unit: string; line: string }): Placed | null {
  if (!isVolumeUnit(unit)) return null
  const said = new Set(line.toLowerCase().match(/\p{L}+/gu) ?? [])
  const shares = (s: Serving) => (s.label.toLowerCase().match(/\p{L}{4,}/gu) ?? []).some((w) => said.has(w))
  const list = (food.servings ?? []).map(named).filter((p) => p.unit && isVolumeUnit(p.unit) && fits(food, ofPortion(p.count, p)))
  const rank = (p: (typeof list)[number]) => (shares(p.s) ? 2 : 0) + (p.unit === unit ? 1 : 0)
  const [best] = list.sort((a, b) => rank(b) - rank(a))
  if (!best?.unit || !isVolumeUnit(best.unit)) return null
  if (best.unit === unit) return ofPortion(amount, best)
  const q = ((amount * VOLUME_UNITS[unit]) / (best.count * VOLUME_UNITS[best.unit])) * best.s.quantity
  return { amount: q < 10 ? Math.round(q * 10) / 10 : Math.round(q), unit: best.s.unit }
}

// "3 eggs", "2 slices of bread", "1 can of cola": a count is in the food's own pieces, or in the portion it names.
function byCount(food: NutritionBasis, { portion, line }: ParsedLine, amount: number): Placed | null {
  const list = (food.servings ?? []).filter((s) => !NOT_ONE.test(s.label)).map(named)
  const pieces = list.filter((p) => !p.unit)
  if (portion && portion !== 'piece') {
    const word = new RegExp(`\\b${portion}(?:e?s)?\\b`, 'i')
    const one = pieces.find((p) => word.test(p.s.label))
    if (one) return ofPortion(amount, one)
    return /^(?:can|tin|jar|pack|packet|package|bottle|carton|box|bag|pouch|tub)$/.test(portion) && food.packageQuantity ? { amount, unit: 'package' } : null
  }
  const says = (word: string) => new RegExp(`\\b${word}(?:e?s)?\\b`, 'i').test(line)
  const whole = pieces.filter((p) => {
    const part = PART.exec(p.s.label)
    return !part || says(part[1])
  })
  // the one the line names ("1 large egg"), else a whole or a medium one, else the first
  const rank = (p: (typeof whole)[number]) =>
    ((p.s.label.match(/\p{L}{3,}/gu) ?? []).some(says) ? 4 : 0) + (p.count === 1 ? 2 : 0) + (/\b(?:whole|medium)\b/i.test(p.s.label) ? 1 : 0)
  const piece = whole.sort((a, b) => rank(b) - rank(a))[0] ?? (food.basisUnit === 'serving' ? list[0] : undefined)
  return piece ? ofPortion(amount, piece) : null
}

export function placeAmount(food: NutritionBasis, p: ParsedLine): Placed | null {
  if (!p.amount) return null
  const { amount, unit } = p
  const placed = !unit ? byCount(food, p, amount) : fits(food, { amount, unit }) ? { amount, unit } : byVolume(food, { amount, unit, line: p.line })
  return placed && fits(food, placed) ? placed : null
}
