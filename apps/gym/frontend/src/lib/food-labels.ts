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
