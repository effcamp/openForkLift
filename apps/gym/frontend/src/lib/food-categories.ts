// The catalogue's groups in the app's language. USDA's food groups are stored in English; a
// category from another source, or one a person gave their own food, keeps its own name.
import { t } from './i18n-core.js'

const USDA: Record<string, () => string> = {
  'Vegetables and Vegetable Products': () => t('Vegetables'),
  'Fruits and Fruit Juices': () => t('Fruit and juices'),
  'Dairy and Egg Products': () => t('Dairy and eggs'),
  'Cereal Grains and Pasta': () => t('Grains and pasta'),
  'Legumes and Legume Products': () => t('Beans and lentils'),
  'Finfish and Shellfish Products': () => t('Fish and seafood'),
  'Nut and Seed Products': () => t('Nuts and seeds'),
  'Beef Products': () => t('Beef'),
  'Poultry Products': () => t('Poultry'),
  'Fats and Oils': () => t('Fats and oils'),
  'Pork Products': () => t('Pork'),
  'Sausages and Luncheon Meats': () => t('Sausages and cold cuts'),
  'Restaurant Foods': () => t('Restaurant foods'),
  'Beverages': () => t('Drinks'),
  'Soups, Sauces, and Gravies': () => t('Soups and sauces'),
  'Spices and Herbs': () => t('Spices and herbs'),
  'Lamb, Veal, and Game Products': () => t('Lamb, veal and game'),
  'Sweets': () => t('Sweets'),
  'Baked Products': () => t('Baked goods'),
}

export function categoryLabel(name: string): string {
  return USDA[name]?.() ?? name
}
