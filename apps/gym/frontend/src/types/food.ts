// The food diary's data as nutrition's handlers send it (/api/nutrition/v1, apps/nutrition
// src/modules/diary and foods). Only the fields the app reads are described; the server sends more.
import type { ISODate } from './model.ts'

/** Nutrient amounts by code ('energy' in kcal, 'protein' in g, ...). A code that is missing is unknown, not zero. */
export type NutrientMap = Partial<Record<string, number>>
/** Why a value is not plain: 'partial' (some items did not know it), 'estimated', ... */
export type NutrientFlags = Partial<Record<string, string>>

/** A portion a food states: 30 g, 250 ml, or one label serving. */
export interface Serving {
  id: string
  label: string
  quantity: number
  unit: 'g' | 'ml' | 'serving'
}

/** What an amount is worked out from: nutrients per 100 g, per 100 ml or per 1 serving. */
export interface NutritionBasis {
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  /** g per ml, when known */
  density?: number | null
  servings?: Serving[]
  defaultServingId?: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
}

/** A food of the catalogue (search, recent). */
export interface Food {
  id: string
  name: string
  brand: string | null
  source: string
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  nutrientFlags?: NutrientFlags
  density: number | null
  servings: Serving[]
  defaultServingId: string | null
  packageQuantity: number | null
  packageUnit: 'g' | 'ml' | null
  /** recent foods: the portion logged last time */
  last?: { amount: number; unit: string; mealSlot?: string } | null
  /** frequent foods: how often it was logged lately */
  times?: number
}

/** A portion of a food this person named themselves ("my scoop": 32 g). Its id starts with "u-". */
export interface MyServing extends Serving {
  foodId: string
}

/** A line of "describe your meal" and the food the catalogue matched it to (POST /foods/describe). */
export interface DescribedLine {
  line: string
  query: string
  food: Food | null
  /** the amount read from the line, in `unit`; null when the line gave none */
  amount: number | null
  unit: string
}

/** An online source the server can search on request: Open Food Facts or USDA. */
export type ExternalProvider = 'off' | 'usda'

/** The food data an entry was logged with: it keeps it, whatever happens to the food later. */
export interface EntrySnapshot {
  source: string
  license?: string | null
  attribution?: string | null
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  density?: number | null
  servings?: Serving[]
  defaultServingId?: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
}

/** One logged food. */
export interface DiaryEntry {
  id: string
  date: ISODate
  mealSlot: string
  position: number
  foodId: string | null
  recipeId: string | null
  name: string
  brand: string | null
  amount: number
  unit: string
  equivalentQuantity: number | null
  equivalentUnit: string | null
  nutrients: NutrientMap
  nutrientFlags: NutrientFlags
  snapshot: EntrySnapshot
}

/** A sum over entries: unknown stays unknown, and a value some entries lacked is flagged 'partial'. */
export interface NutrientTotals {
  totals: NutrientMap
  flags: NutrientFlags
  missing: Partial<Record<string, number>>
  count: number
}

export interface DiaryMeal {
  id: string
  name: string
  entries: DiaryEntry[]
  subtotal: NutrientTotals
}

/** One day of the diary (GET /diary/:date). */
export interface DiaryDay {
  date: ISODate
  meals: DiaryMeal[]
  drinks: { entries: (DiaryEntry & { ml: number })[]; ml: number; mealMl: number; subtotal: NutrientTotals }
  totals: { food: NutrientTotals; supplements: NutrientTotals; combined: NutrientTotals }
  note: string | null
}

/** The day's targets (GET /me/targets): null until they are set. */
export interface DayTargets {
  energy?: number
  protein?: number
  carbohydrate?: number
  fat?: number
  fibre?: number
  water?: number
}

/** A new entry (POST /diary/entries). */
export interface NewEntry {
  date: ISODate
  mealSlot: string
  amount: number
  unit: string
  sourceKind: 'search' | 'recent' | 'favourite' | 'custom' | 'copy'
  foodId?: string
  recipeId?: string
  /** a quick entry: a name and the numbers for the whole portion (amount 1, unit 'serving') */
  custom?: { name: string; nutrients: NutrientMap }
  /** numbers someone guessed or read off a menu, not weighed */
  estimated?: boolean
  /** a food that is not in the catalogue (an entry logged again from its own snapshot) */
  snapshot?: { name: string; brand: string | null; source: string; basisUnit: 'g' | 'ml' | 'serving'; nutrients: NutrientMap; servings: Serving[]; defaultServingId: string | null; license: string | null; attribution: string | null }
}

/** A change to an entry (PATCH /diary/entries/:id). */
export interface EntryPatch {
  amount?: number
  unit?: string
  mealSlot?: string
  date?: ISODate
}
