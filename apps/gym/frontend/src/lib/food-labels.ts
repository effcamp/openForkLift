// Words for the food screens that come from codes: the macros, and the meals nutrition starts
// every diary with. A meal someone named themselves keeps its own name.
import { t } from './i18n-core.js'
import { fmtNum } from './format.js'

export function macroLabel(code: string): string {
  if (code === 'energy') return t('kcal')
  if (code === 'protein') return t('Protein')
  if (code === 'carbohydrate') return t('Carbs')
  if (code === 'fat') return t('Fat')
  return code
}

const MEALS: Record<string, () => string> = {
  breakfast: () => t('Breakfast'),
  lunch: () => t('Lunch'),
  dinner: () => t('Dinner'),
  snacks: () => t('Snacks'),
  drinks: () => t('Drinks'),
}

/** A meal's name: the built-in ones in the app's language, the rest as they were named. */
export function mealLabel(m: { id: string; name: string }): string {
  const own = MEALS[m.id]
  // nutrition's defaults carry their English names; a renamed default keeps its new name
  return own && (!m.name || m.name.toLowerCase() === m.id) ? own() : m.name
}

/** "1 food", "3 foods". */
export const foodsCount = (n: number): string => (n === 1 ? t('1 food') : t('{0} foods', fmtNum(n)))

/** "1 day", "3 days". */
export const daysCount = (n: number): string => (n === 1 ? t('1 day') : t('{0} days', fmtNum(n)))

const NUTRIENTS: Record<string, () => string> = {
  vitamin_a: () => t('Vitamin A'), vitamin_b1: () => t('Vitamin B1'), vitamin_b2: () => t('Vitamin B2'), vitamin_b3: () => t('Niacin'),
  vitamin_b5: () => t('Pantothenic acid'), vitamin_b6: () => t('Vitamin B6'), vitamin_b7: () => t('Biotin'), vitamin_b9: () => t('Folate'),
  vitamin_b12: () => t('Vitamin B12'), vitamin_c: () => t('Vitamin C'), vitamin_d: () => t('Vitamin D'), vitamin_e: () => t('Vitamin E'),
  vitamin_k: () => t('Vitamin K'), calcium: () => t('Calcium'), iron: () => t('Iron'), magnesium: () => t('Magnesium'),
  phosphorus: () => t('Phosphorus'), potassium: () => t('Potassium'), zinc: () => t('Zinc'), copper: () => t('Copper'),
  manganese: () => t('Manganese'), selenium: () => t('Selenium'), iodine: () => t('Iodine'), omega3_ala: () => t('Omega-3 ALA'),
  sodium: () => t('Sodium'), caffeine: () => t('Caffeine'), fibre: () => t('Fibre'),
}

/** A vitamin's or mineral's name in the app's language (nutrition's registry codes). */
export const nutrientLabel = (code: string): string => (NUTRIENTS[code] ?? (() => code))()

/** A vitamin or mineral amount: "14 mg", "2.4 µg" (one decimal under 10). */
export const amountText = (v: number, unit: string): string => `${fmtNum(v < 10 ? Math.round(v * 10) / 10 : Math.round(v))} ${unit}`
