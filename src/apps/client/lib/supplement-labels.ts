// Words for drinks and supplements that come from codes: the drink presets, a supplement's
// category and form, the nutrients a label line can be, and a serving's unit.
import { t } from '@forklift/core/i18n'
import type { DrinkId } from './drinks.ts'
import type { SupplementCategory, SupplementForm } from '@forklift/contract/food/types'

const DRINK: Record<DrinkId, () => string> = {
  water: () => t('Water'),
  sparkling: () => t('Sparkling water'),
  tea: () => t('Tea'),
  coffee: () => t('Coffee'),
  soda: () => t('Soft drink'),
  diet: () => t('Diet soft drink'),
  juice: () => t('Juice'),
  energy: () => t('Energy drink'),
  beer: () => t('Beer'),
  wine: () => t('Wine'),
  spirits: () => t('Spirits')
}
export const drinkName = (id: DrinkId): string => DRINK[id]()

const CATEGORY: Record<SupplementCategory, () => string> = {
  creatine: () => t('Creatine'),
  protein: () => t('Protein'),
  preworkout: () => t('Pre-workout'),
  electrolyte: () => t('Electrolytes'),
  vitamin: () => t('Vitamin'),
  mineral: () => t('Mineral'),
  multivitamin: () => t('Multivitamin'),
  omega3: () => t('Omega-3'),
  other: () => t('Other')
}
export const categoryLabel = (c: string): string => (CATEGORY[c as SupplementCategory] ?? CATEGORY.other)()

const FORM: Record<SupplementForm, () => string> = {
  powder: () => t('Powder'),
  capsule: () => t('Capsule'),
  tablet: () => t('Tablet'),
  softgel: () => t('Softgel'),
  liquid: () => t('Liquid'),
  gummy: () => t('Gummy'),
  other: () => t('Other')
}
export const formLabel = (f: string): string => (FORM[f as SupplementForm] ?? FORM.other)()

/** A serving's unit in words, for the units the app knows; any other stays as the label wrote it. */
export function servingUnitLabel(u: string, n: number): string {
  const one = n === 1
  const words: Record<string, () => string> = {
    capsule: () => (one ? t('capsule') : t('capsules')),
    tablet: () => (one ? t('tablet') : t('tablets')),
    softgel: () => (one ? t('softgel') : t('softgels')),
    scoop: () => (one ? t('scoop') : t('scoops')),
    gummy: () => (one ? t('gummy') : t('gummies')),
    serving: () => (one ? t('serving') : t('servings'))
  }
  return words[u]?.() ?? u
}

/** The nutrients a label line can be, with the unit nutrition keeps each in (its nutrients registry). */
export const LABEL_NUTRIENTS: [code: string, unit: string, label: () => string][] = [
  ['energy', 'kcal', () => t('Energy')],
  ['protein', 'g', () => t('Protein')],
  ['carbohydrate', 'g', () => t('Carbs')],
  ['sugars', 'g', () => t('Sugars')],
  ['fat', 'g', () => t('Fat')],
  ['fibre', 'g', () => t('Fibre')],
  ['omega3_epa', 'mg', () => t('Omega-3 EPA')],
  ['omega3_dha', 'mg', () => t('Omega-3 DHA')],
  ['sodium', 'mg', () => t('Sodium')],
  ['potassium', 'mg', () => t('Potassium')],
  ['calcium', 'mg', () => t('Calcium')],
  ['magnesium', 'mg', () => t('Magnesium')],
  ['phosphorus', 'mg', () => t('Phosphorus')],
  ['iron', 'mg', () => t('Iron')],
  ['zinc', 'mg', () => t('Zinc')],
  ['copper', 'mg', () => t('Copper')],
  ['manganese', 'mg', () => t('Manganese')],
  ['selenium', 'µg', () => t('Selenium')],
  ['iodine', 'µg', () => t('Iodine')],
  ['vitamin_a', 'µg', () => t('Vitamin A')],
  ['vitamin_b1', 'mg', () => t('Vitamin B1')],
  ['vitamin_b2', 'mg', () => t('Vitamin B2')],
  ['vitamin_b3', 'mg', () => t('Vitamin B3')],
  ['vitamin_b5', 'mg', () => t('Vitamin B5')],
  ['vitamin_b6', 'mg', () => t('Vitamin B6')],
  ['vitamin_b7', 'µg', () => t('Biotin')],
  ['vitamin_b9', 'µg', () => t('Folate')],
  ['vitamin_b12', 'µg', () => t('Vitamin B12')],
  ['vitamin_c', 'mg', () => t('Vitamin C')],
  ['vitamin_d', 'µg', () => t('Vitamin D')],
  ['vitamin_e', 'mg', () => t('Vitamin E')],
  ['vitamin_k', 'µg', () => t('Vitamin K')],
  ['caffeine', 'mg', () => t('Caffeine')],
  ['creatine', 'g', () => t('Creatine')]
]

export function nutrientLabel(code: string): string {
  return LABEL_NUTRIENTS.find(n => n[0] === code)?.[2]() ?? code
}
