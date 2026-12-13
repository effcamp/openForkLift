import type { MessageKey, T } from '@/i18n'

/** USDA food groups (the catalogue stores them in English) and their names in every language */
export const CAT_KEY: Record<string, string> = {
  'Vegetables and Vegetable Products': 'veg',
  'Fruits and Fruit Juices': 'fruit',
  'Dairy and Egg Products': 'dairy',
  'Cereal Grains and Pasta': 'grains',
  'Legumes and Legume Products': 'legumes',
  'Finfish and Shellfish Products': 'fish',
  'Nut and Seed Products': 'nuts',
  'Beef Products': 'beef',
  'Poultry Products': 'poultry',
  'Fats and Oils': 'fats',
  'Pork Products': 'pork',
  'Sausages and Luncheon Meats': 'sausages',
  'Restaurant Foods': 'restaurant',
  'Beverages': 'beverages',
  'Soups, Sauces, and Gravies': 'soups',
  'Spices and Herbs': 'spices',
  'Lamb, Veal, and Game Products': 'game',
  'Sweets': 'sweets',
  'Baked Products': 'baked',
}

/** A catalogue category in the reader's language; names we do not know (other sources) stay as they are. */
export const catLabel = (t: T, c: string) => (CAT_KEY[c] ? t(`foods.cat.${CAT_KEY[c]}` as MessageKey) : c)
