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
  /** a catalogue group ("Dairy and Egg Products"), or one a person gave their own food */
  category?: string | null
  barcode?: string | null
  /** the food this one is a copy of: it then stays out of search and lists */
  duplicateOf?: string | null
  /** who added it: your own foods carry your id, the catalogue's none */
  createdBy?: string | null
}

/** A catalogue group and how many foods are in it (GET /foods/categories). */
export interface FoodCategory { name: string; count: number }

/** A food of your own as the server takes it (POST and PUT /foods): values per 100 g or 100 ml. */
export interface OwnFoodBody {
  name: string
  brand: string | null
  category: string | null
  barcode: string | null
  basisUnit: 'g' | 'ml'
  nutrients: Record<string, number>
  servings: { label: string; quantity: number; unit: 'g' | 'ml' }[]
  packageQuantity: number | null
}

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
  sourceKind: 'search' | 'recent' | 'copy'
  foodId?: string
  recipeId?: string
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
