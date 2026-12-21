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
  RecentRecipe,
  Recipe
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
 * Whether a food or a recipe is usually logged in a meal. A food not logged lately, or from a server that
 * does not count meals yet, goes by the meal it was logged in last. One only ever put in a recipe has none.
 */
export function usualIn(x: Pick<Food, 'meals' | 'last'>, meal: string): boolean {
  const all = Object.values(x.meals ?? {}).reduce((a, n) => a + n, 0)
  return all ? (x.meals?.[meal] ?? 0) / all >= USUAL_SHARE : x.last?.mealSlot === meal
}

/** What is usual in the meal first, then the rest, each in the order it came. */
const usualFirst = <T>(list: readonly T[], usual: (x: T) => boolean): T[] => [
  ...list.filter(usual),
  ...list.filter(x => !usual(x))
]

/** A row of "Recent". */
export type RecentItem = { food: Food } | { recipe: Recipe }

/** The foods used and the recipes logged lately in one list, newest first, the meal's usual ones before the rest. */
export function byLastUse(
  r: { items: Food[]; recipes?: RecentRecipe[] },
  mine: readonly Recipe[],
  meal: string
): RecentItem[] {
  const foods = r.items.map(food => ({ at: food.usedAt ?? 0, usual: usualIn(food, meal), row: { food } }))
  const recipes = (r.recipes ?? []).flatMap(({ id, usedAt, meals }) => {
    const recipe = mine.find(x => x.id === id)
    return recipe ? [{ at: usedAt, usual: usualIn({ meals }, meal), row: { recipe } }] : []
  })
  const newest = [...foods, ...recipes].sort((a, b) => b.at - a.at)
  return usualFirst(newest, x => x.usual).map(x => x.row)
}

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
      f => usualIn(f, meal)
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
}

/**
 * The list "describe your meal" shows: a found food at the amount the line gave, else where its
 * amount starts (a piece, a label serving, 100 g); a line nothing matched stays unticked.
 */
export function describedItems(lines: readonly DescribedLine[]): DescribedItem[] {
  return lines.map((l, i) => {
    const start = l.food && l.amount == null ? defaultAmount(basisOf(l.food)) : null
    return {
      key: `${i}`,
      line: l.line,
      food: l.food,
      amount: start ? start.amount : l.amount,
      unit: start ? start.unit : l.unit,
      on: !!l.food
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
