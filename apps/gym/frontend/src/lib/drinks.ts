// Drinks and the water goal (nutrition's lib/client/drinks.ts and Today's water card; root
// docs/WAVE3.md step 3, area 5). A drink is a diary entry in the day's Drinks slot, logged from a
// preset: water and sparkling water are zero across the board, the others carry typical values per
// 100 ml (rounded from USDA reference data) and are logged as estimates, so a product from the
// catalogue is always the more exact choice. What counts toward the water goal is the server's to
// work out (every drink without alcohol, and what was drunk with a meal): the day says `drinks.ml`.
import type { DiaryEntry, NewEntry, NutrientMap } from '../types/food.ts'

/** The diary's slot for drinks: always there, never one of the meals. */
export const DRINKS_SLOT = 'drinks'

export type DrinkId = 'water' | 'sparkling' | 'tea' | 'coffee' | 'soda' | 'diet' | 'juice' | 'energy' | 'beer' | 'wine' | 'spirits'

export interface DrinkKind {
  id: DrinkId
  /** per 100 ml */
  per100: NutrientMap
  /** one-tap sizes in ml */
  sizes: number[]
}

// a measured zero: water has no energy, protein, fat, sugar or alcohol, so a glass of it never
// makes a day's totals look incomplete
const ZERO = { energy: 0, protein: 0, carbohydrate: 0, fat: 0, sugars: 0, fibre: 0, alcohol: 0 }

export const DRINKS: DrinkKind[] = [
  { id: 'water', per100: { ...ZERO }, sizes: [250, 330, 500, 750, 1000] },
  { id: 'sparkling', per100: { ...ZERO }, sizes: [250, 330, 500, 1000] },
  { id: 'tea', per100: { ...ZERO, energy: 1, carbohydrate: 0.3, caffeine: 20 }, sizes: [200, 300, 500] },
  { id: 'coffee', per100: { ...ZERO, energy: 1, protein: 0.1, caffeine: 40 }, sizes: [30, 150, 250, 350] },
  { id: 'soda', per100: { ...ZERO, energy: 42, carbohydrate: 10.6, sugars: 10.6 }, sizes: [250, 330, 500] },
  { id: 'diet', per100: { ...ZERO, energy: 0.3 }, sizes: [250, 330, 500] },
  { id: 'juice', per100: { ...ZERO, energy: 45, protein: 0.7, fat: 0.2, carbohydrate: 10.4, sugars: 8.4, fibre: 0.2 }, sizes: [200, 250, 330] },
  { id: 'energy', per100: { ...ZERO, energy: 45, carbohydrate: 11, sugars: 11, caffeine: 32 }, sizes: [250, 355, 500] },
  { id: 'beer', per100: { ...ZERO, energy: 43, protein: 0.5, carbohydrate: 3.6, alcohol: 3.9 }, sizes: [330, 500] },
  { id: 'wine', per100: { ...ZERO, energy: 83, protein: 0.1, carbohydrate: 2.6, sugars: 0.8, alcohol: 10.6 }, sizes: [100, 150, 200] },
  { id: 'spirits', per100: { ...ZERO, energy: 231, alcohol: 33.4 }, sizes: [20, 40] },
]

/** The one-tap glasses on the day's water card. */
export const QUICK_WATER = [250, 500]

export const drinkById = (id: string): DrinkKind | undefined => DRINKS.find(d => d.id === id)

/** Water and sparkling water: nothing to estimate. */
export const isPlain = (d: DrinkKind): boolean => d.id === 'water' || d.id === 'sparkling'

/** Alcohol does not count toward the water goal. */
export const isAlcoholic = (d: DrinkKind): boolean => (d.per100.alcohol ?? 0) > 0

/** The diary entry for `ml` of a preset drink, in the Drinks slot. `name` is in the app's language. */
export function drinkEntry(d: DrinkKind, ml: number, date: string, name: string, attribution: string): NewEntry {
  return {
    date,
    mealSlot: DRINKS_SLOT,
    amount: ml,
    unit: 'ml',
    sourceKind: 'drink',
    estimated: !isPlain(d),
    snapshot: {
      name, brand: null, source: 'drink', sourceId: d.id, basisUnit: 'ml', nutrients: d.per100,
      servings: [], defaultServingId: null, license: null, attribution,
    },
  }
}

/** What `ml` of a drink holds, for the numbers under the sizes; a value the preset does not state stays out. */
export function drinkNutrients(d: DrinkKind, ml: number): NutrientMap {
  const out: NutrientMap = {}
  for (const [k, v] of Object.entries(d.per100)) if (typeof v === 'number') out[k] = (v * ml) / 100
  return out
}

/**
 * The amount to keep when another drink is picked: the same if that drink offers it, else its
 * second size (a mug, not an espresso), else its only one.
 */
export function sizeFor(d: DrinkKind, ml: number | null): number {
  if (ml != null && d.sizes.includes(ml)) return ml
  return d.sizes[Math.min(1, d.sizes.length - 1)]!
}

/** A third number under a drink: alcohol when it has some, else caffeine, else none. */
export function thirdOf(d: DrinkKind): 'alcohol' | 'caffeine' | null {
  if ((d.per100.alcohol ?? 0) > 0) return 'alcohol'
  if ((d.per100.caffeine ?? 0) > 0) return 'caffeine'
  return null
}

export interface WaterProgress {
  ml: number
  /** the goal in ml, or null when none is set */
  goal: number | null
  /** 0 to 1 of the goal, capped; null without a goal */
  share: number | null
  /** ml still to drink; 0 once reached; null without a goal */
  left: number | null
  done: boolean
}

/** How far along the water goal a day is. */
export function waterProgress(ml: number, goal: number | null | undefined): WaterProgress {
  const g = typeof goal === 'number' && goal > 0 ? goal : null
  const have = Math.max(0, Math.round(ml || 0))
  return {
    ml: have,
    goal: g,
    share: g == null ? null : Math.min(1, have / g),
    left: g == null ? null : Math.max(0, g - have),
    done: g != null && have >= g,
  }
}

/** Litres for the water card: "1.25" from 1250 ml, at most two decimals, no trailing zeros. */
export function litres(ml: number): number {
  return Math.round(ml / 10) / 100
}

/** The preset a diary entry was logged from, if it was one. */
export function presetOf(e: Pick<DiaryEntry, 'snapshot'>): DrinkKind | undefined {
  const s = e.snapshot as DiaryEntry['snapshot'] & { sourceId?: string | null }
  return s.source === 'drink' && s.sourceId ? drinkById(s.sourceId) : undefined
}
