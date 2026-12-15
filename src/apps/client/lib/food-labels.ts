// Words for the food screens that come from codes: the macros, and the meals nutrition starts
// every diary with. A meal someone named themselves keeps its own name.
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { amountIn, drinkIn, energyIn, foodPrefs, volumeIn, type FoodPrefs } from '@forklift/core/food-prefs'

export function macroLabel(code: string): string {
  if (code === 'energy') return energyUnitLabel()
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
  drinks: () => t('Drinks')
}

/** A meal's name: the built-in ones, the rest as they were named. */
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
  vitamin_a: () => t('Vitamin A'),
  vitamin_b1: () => t('Vitamin B1'),
  vitamin_b2: () => t('Vitamin B2'),
  vitamin_b3: () => t('Niacin'),
  vitamin_b5: () => t('Pantothenic acid'),
  vitamin_b6: () => t('Vitamin B6'),
  vitamin_b7: () => t('Biotin'),
  vitamin_b9: () => t('Folate'),
  vitamin_b12: () => t('Vitamin B12'),
  vitamin_c: () => t('Vitamin C'),
  vitamin_d: () => t('Vitamin D'),
  vitamin_e: () => t('Vitamin E'),
  vitamin_k: () => t('Vitamin K'),
  calcium: () => t('Calcium'),
  iron: () => t('Iron'),
  magnesium: () => t('Magnesium'),
  phosphorus: () => t('Phosphorus'),
  potassium: () => t('Potassium'),
  zinc: () => t('Zinc'),
  copper: () => t('Copper'),
  manganese: () => t('Manganese'),
  selenium: () => t('Selenium'),
  iodine: () => t('Iodine'),
  omega3_ala: () => t('Omega-3 ALA'),
  omega3_epa: () => t('Omega-3 EPA'),
  omega3_dha: () => t('Omega-3 DHA'),
  saturated_fat: () => t('Saturated fat'),
  monounsaturated_fat: () => t('Monounsaturated fat'),
  polyunsaturated_fat: () => t('Polyunsaturated fat'),
  trans_fat: () => t('Trans fat'),
  cholesterol: () => t('Cholesterol'),
  sugars: () => t('Sugars'),
  starch: () => t('Starch'),
  alcohol: () => t('Alcohol'),
  creatine: () => t('Creatine'),
  sodium: () => t('Sodium'),
  caffeine: () => t('Caffeine'),
  fibre: () => t('Fibre')
}

/** A nutrient's name, the macros aside (nutrition's registry codes). */
export const nutrientLabel = (code: string): string => (NUTRIENTS[code] ?? (() => code))()

/** A vitamin or mineral amount: "14 mg", "2.4 µg" (one decimal under 10). */
export const amountText = (v: number, unit: string): string =>
  `${fmtNum(v < 10 ? Math.round(v * 10) / 10 : Math.round(v))} ${unit}`

// ------------------------------------------------- energy and amounts, as the settings say --

/** The energy unit as shown: kcal or kJ. */
export const energyUnitLabel = (p: FoodPrefs = foodPrefs()): string => (p.energyUnit === 'kj' ? 'kJ' : t('kcal'))

/** An energy as a whole number in the unit shown ("2,000" or "8,368"), from kcal. */
export const energyNum = (kcal: number, p: FoodPrefs = foodPrefs()): string =>
  fmtNum(Math.round(energyIn(kcal, p.energyUnit)))

/** An energy with its unit: "2,000 kcal" or "8,368 kJ", from kcal. */
export const energyText = (kcal: number, p: FoodPrefs = foodPrefs()): string =>
  `${energyNum(kcal, p)} ${energyUnitLabel(p)}`

/** A weight or volume as it reads with the setting: "115 g", "4.1 oz", "8.5 fl oz". */
export function measureText(q: number, unit: 'g' | 'ml', p: FoodPrefs = foodPrefs()): string {
  const m = amountIn(q, unit, p.unitSystem)
  return `${fmtNum(m.value)} ${m.unit}`
}

/** A day's drinks or a water goal: "2.5 l", "750 ml" or "68 fl oz". */
export function drinkText(ml: number, p: FoodPrefs = foodPrefs()): string {
  const m = drinkIn(ml, p.unitSystem)
  return `${fmtNum(m.value)} ${m.unit}`
}

/** The unit drinks are typed in. */
export const volumeUnitLabel = (p: FoodPrefs = foodPrefs()): string => (p.unitSystem === 'imperial' ? 'fl oz' : 'ml')

/** A macro's number as shown beside macroLabel: energy in the unit shown, grams whole. */
export const macroNum = (code: string, v: number): string => (code === 'energy' ? energyNum(v) : fmtNum(Math.round(v)))

/** A drink's amount as typed and logged: "250 ml" or "8 fl oz" (kept in ml either way). */
export const volumeText = (ml: number, p: FoodPrefs = foodPrefs()): string =>
  `${fmtNum(volumeIn(ml, p.unitSystem))} ${volumeUnitLabel(p)}`
