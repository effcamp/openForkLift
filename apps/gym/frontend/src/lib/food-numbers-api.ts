// What the numbers say (root docs/WAVE3.md step 3, area 7): nutrition's analytics handlers in the
// one API (/api/nutrition/v1/analytics, apps/nutrition src/modules/analytics) and the shopping list
// (/diary/shopping). Same transport and errors as the diary's calls (lib/food-api.ts).
import { req } from './food-api.ts'
import type { HistoryDay, NutrientReport, NutrientSources, ShoppingItem } from '../types/food.ts'

const enc = encodeURIComponent

/** Vitamins and minerals: a day's average over the range against the reference for your sex and age. */
export const nutrientReport = (from: string, to: string) =>
  req<NutrientReport>(`/analytics/nutrients?from=${enc(from)}&to=${enc(to)}`)

/** Where to get more of one nutrient: your usual portions first, then plain foods rich in it. */
export const nutrientSources = (code: string, per: '100g' | '100kcal', today: string) =>
  req<NutrientSources>(`/analytics/sources?nutrient=${enc(code)}&per=${per}&date=${enc(today)}`)

/** Each day of a range with what was eaten and its targets (this week so far reads energy). */
export async function historyDays(from: string, to: string): Promise<HistoryDay[]> {
  return (await req<{ days?: HistoryDay[] }>(`/analytics/history?from=${enc(from)}&to=${enc(to)}`)).days ?? []
}

/** Every food of the planned days in the range, added up by weight or volume. */
export async function shoppingList(from: string, to: string): Promise<ShoppingItem[]> {
  return (await req<{ items?: ShoppingItem[] }>(`/diary/shopping?from=${enc(from)}&to=${enc(to)}`)).items ?? []
}
