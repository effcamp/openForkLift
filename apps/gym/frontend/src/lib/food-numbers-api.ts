// What the numbers say (root docs/WAVE3.md step 3, area 7): nutrition's analytics handlers in the
// one API (/api/nutrition/v1/analytics, apps/nutrition src/modules/analytics). Same transport and
// errors as the diary's calls (lib/food-api.ts).
import { req } from './food-api.ts'
import type { NutrientReport, NutrientSources } from '../types/food.ts'

const enc = encodeURIComponent

/** Vitamins and minerals: a day's average over the range against the reference for your sex and age. */
export const nutrientReport = (from: string, to: string) => req<NutrientReport>(`/analytics/nutrients?from=${enc(from)}&to=${enc(to)}`)

/** Where to get more of one nutrient: your usual portions first, then plain foods rich in it. */
export const nutrientSources = (code: string, per: '100g' | '100kcal', today: string) =>
  req<NutrientSources>(`/analytics/sources?nutrient=${enc(code)}&per=${per}&date=${enc(today)}`)
