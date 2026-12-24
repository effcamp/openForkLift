// The rules behind the faster ways to log food: recent
// searches worth offering, the protein a food gives per kcal, this person's own portions next to
// the food's, a quick entry typed off a menu, and the foods "describe your meal" found. Pure, so
// they have tests beside them; the screens are views/FoodAdd.tsx and the sheets of components/FoodFab.tsx.
import { defaultAmount, nutrientsFor, basisOf } from './food-amount.ts'
import type {
  DescribedLine,
  DiaryEntry,
  Food,
  MyServing,
  NutrientMap,
  NutritionBasis,
  SameName
} from '@forklift/contract/food/types'

/**
 * The searches to offer again, newest first: one of each (case aside), and without the ones that
 * were only the start of a longer search ("chick" on the way to "chicken breast"), since the server
 * remembers what the list showed while typing paused.
 */
export function tidySearches(list: readonly string[], max = 6): string[] {
  const words = list.map(q => q.trim()).filter(q => q.length >= 2)
  const low = words.map(q => q.toLowerCase())
  const out: string[] = []
  const seen = new Set<string>()
  words.forEach((q, i) => {
    const l = low[i]!
    if (seen.has(l)) return
    if (low.some(o => o !== l && o.startsWith(l))) return
    seen.add(l)
    out.push(q)
  })
  return out.slice(0, max)
}

/** A meal is one of a food's usual ones from this share of the times it was logged lately. */
const USUAL_SHARE = 1 / 4

/**
 * Whether a food is usually logged in a meal. One not logged lately, or from a server that
 * does not count meals yet, goes by the meal it was logged in last. One only ever put in a recipe has none.
 */
export function usualIn(x: Pick<Food, 'meals' | 'last'>, meal: string): boolean {
  const all = Object.values(x.meals ?? {}).reduce((a, n) => a + n, 0)
  return all ? (x.meals?.[meal] ?? 0) / all >= USUAL_SHARE : x.last?.mealSlot === meal
}

/** The meal's usual foods first, then the rest, each in the order they came: all "Recent" needs for a meal. */
export const usualFirst = (foods: readonly Food[], meal: string): Food[] => [
  ...foods.filter(f => usualIn(f, meal)),
  ...foods.filter(f => !usualIn(f, meal))
]

/**
 * "Most often" for a meal: what is logged most in it (`inMeal`, when that was asked for), then the
 * foods logged most in all, the meal's usual ones first.
 */
export function mostOften(all: readonly Food[], inMeal: readonly Food[], meal: string): Food[] {
  const first = new Set(inMeal.map(f => f.id))
  return [
    ...inMeal,
    ...usualFirst(
      all.filter(f => !first.has(f.id)),
      meal
    )
  ]
}

/** What is named with every word of a search, in any order: "oats pro" finds "Protein overnight oats". */
export function namedLike<T extends { name: string }>(list: readonly T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return list.filter(x => words.every(w => x.name.toLowerCase().includes(w)))
}

/** Grams of protein per 100 kcal, or null when the food does not say, or has next to no energy. */
export function proteinPer100kcal(n: NutrientMap): number | null {
  const p = n.protein,
    e = n.energy
  if (typeof p !== 'number' || typeof e !== 'number' || e < 10) return null
  return Math.round((p / e) * 1000) / 10
}

/** The food's own portions and, after them, the ones this person named for it ("my scoop"). */
export function withOwnServings(
  b: NutritionBasis,
  foodId: string | null | undefined,
  mine: readonly MyServing[]
): NutritionBasis {
  if (!foodId) return b
  const have = new Set((b.servings ?? []).map(s => s.id))
  const add = mine.filter(m => m.foodId === foodId && !have.has(m.id)).map(({ foodId: _f, ...s }) => s)
  return add.length ? { ...b, servings: [...(b.servings ?? []), ...add] } : b
}

/** The own portion an amount is in ("serving:u-…"), if it is one. */
export function ownServingOf(unit: string, mine: readonly MyServing[]): MyServing | null {
  return unit.startsWith('serving:u-') ? (mine.find(m => `serving:${m.id}` === unit) ?? null) : null
}

export type QuickValues = Record<'energy' | 'protein' | 'carbohydrate' | 'fat', number | null>

/**
 * kcal from the macros when the energy was left empty: 4 per g of protein and carbs, 9 per g of
 * fat. Only with all three: a macro left empty is unknown, not zero. null otherwise.
 */
export function energyFromMacros(v: QuickValues): number | null {
  if (v.energy != null || v.protein == null || v.carbohydrate == null || v.fat == null) return null
  return Math.round(v.protein * 4 + v.carbohydrate * 4 + v.fat * 9)
}

/** A quick entry's nutrients: what was typed, and the energy worked out when it was left empty. null when nothing was typed. */
export function quickNutrients(v: QuickValues): NutrientMap | null {
  const out: NutrientMap = {}
  for (const [k, x] of Object.entries(v)) if (x != null && Number.isFinite(x) && x >= 0) out[k] = x
  const kcal = energyFromMacros(v)
  if (kcal != null) out.energy = kcal
  return Object.keys(out).length ? out : null
}

/** Whether an entry is a quick entry: its name and numbers were typed, so they can be typed again. */
export const isQuickEntry = (e: Pick<DiaryEntry, 'foodId' | 'recipeId' | 'snapshot'>): boolean =>
  !e.foodId && !e.recipeId && e.snapshot.source === 'custom'

/** A quick entry as it is changed: what was eaten of it, with the numbers rounded as they are typed. */
export function quickOf(e: Pick<DiaryEntry, 'name' | 'nutrients' | 'equivalentQuantity' | 'equivalentUnit'>): {
  name: string
  values: QuickValues
  weightG: number | null
  /** what else it holds, which the form does not show and keeps */
  rest: NutrientMap
} {
  const { energy, protein, carbohydrate, fat, ...rest } = e.nutrients
  const tenth = (v: number | null | undefined) => (typeof v === 'number' ? Math.round(v * 10) / 10 : null)
  return {
    name: e.name,
    values: {
      energy: tenth(energy),
      protein: tenth(protein),
      carbohydrate: tenth(carbohydrate),
      fat: tenth(fat)
    },
    weightG: e.equivalentUnit === 'g' ? tenth(e.equivalentQuantity) : null,
    rest
  }
}

/** One food found by "describe your meal", as the list shows it: ticked, with an amount to change. */
export interface DescribedItem {
  key: string
  line: string
  food: Food | null
  amount: number | null
  unit: string
  on: boolean
  /** what else the line may mean: called the same */
  sameName?: SameName[]
}

/**
 * The list "describe your meal" shows: a found food at the amount the line gave. One without an amount the
 * app could place has none, and is not ticked: a guess would be logged as if it had been eaten.
 */
export function describedItems(lines: readonly DescribedLine[]): DescribedItem[] {
  return lines.map((l, i) => {
    const open = l.amount ? null : l.food
    return {
      key: `${i}`,
      line: l.line,
      food: l.food,
      amount: l.amount || null,
      unit: open ? defaultAmount(basisOf(open)).unit : l.unit,
      on: !!l.food && !open,
      ...(l.sameName ? { sameName: l.sameName } : {})
    }
  })
}

/** What one found food gives at its amount; null when it cannot be worked out here (the server still can). */
export function describedNutrients(i: DescribedItem): NutrientMap | null {
  return i.food && i.amount ? nutrientsFor(basisOf(i.food), i.amount, i.unit) : null
}

/** The ticked foods with an amount, and their kcal; `atLeast` when some of them do not say. */
export function describedTotal(items: readonly DescribedItem[]): {
  chosen: DescribedItem[]
  kcal: number
  atLeast: boolean
} {
  const chosen = items.filter(i => i.on && i.food && i.amount && i.amount > 0)
  let kcal = 0,
    atLeast = false
  for (const i of chosen) {
    const e = describedNutrients(i)?.energy
    if (typeof e === 'number') kcal += e
    else atLeast = true
  }
  return { chosen, kcal: Math.round(kcal), atLeast }
}
