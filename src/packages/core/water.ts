// What counts as water: how much of a diary entry is liquid, and how much of that goes toward the
// day's water goal. The server works a day out by this (packages/food, modules/diary), and the app
// what waits on the phone to be sent (apps/client, lib/food-outbox.ts), so both say the same.

/** Drinks live in a slot of the diary of their own: always there, never one of the meals. */
export const DRINKS_SLOT = 'drinks'

/** The units of volume an amount can be in, in ml. */
export const VOLUME_UNITS = {
  ml: 1,
  l: 1000,
  cl: 10,
  dl: 100,
  fl_oz: 29.5735295625,
  cup: 236.5882365,
  tbsp: 14.78676478125,
  tsp: 4.92892159375
} as const

interface Amount {
  amount: number
  unit: string
  /** what the amount is in g or ml, where that is known */
  equivalentQuantity: number | null
  equivalentUnit: string | null
}
export interface WaterEntry extends Amount {
  mealSlot: string
  /** what the amount holds */
  nutrients: { alcohol?: number | null | undefined; energy?: number | null | undefined }
  name?: string | null
  /** the names of the food's portions, as one text; else they are read from the snapshot */
  servingLabels?: string | null
  snapshot?: { servings?: { label: string }[] | undefined; density?: number | null | undefined } | null
}

/** How much of an entry is liquid, in ml: from a volume unit, or from the ml a serving stands for. */
export function volumeMl(e: Amount): number {
  const f = (VOLUME_UNITS as Record<string, number>)[e.unit]
  if (f) return e.amount * f
  if (e.equivalentUnit === 'ml' && e.equivalentQuantity) return e.equivalentQuantity
  return 0
}

/** Lighter than this (g per ml) is not a drink either: a cup of rice, oats or chickpeas has air in it. */
const DRINK_MIN_DENSITY = 0.9
/** Thicker than this (kcal per ml) is not a drink: oil, cream, syrup, a sauce measured in spoons. */
const DRINK_MAX_KCAL_PER_ML = 1.5

const DRINK_WORDS =
  /\b(drinks?|beverages?|getranke?|boissons?|bevande|bebidas?|juice|saft|schorle|jus|succo|zumo|sumo|nectar|tea|tee|eistee|iced? tea|infusion|coffee|kaffee|cafe|caffe|espresso|cappuccino|latte( macchiato)?|cola|coke|soda|limonade|lemonade|limo|gazosa|water|wasser|eau|acqua|agua|milk|milch|lait|leche|leite|smoothie|shake|kombucha|energy|monster|red bull|rivella|sprite|fanta|pepsi|isotonic|sports drink)\b/
const VOLUME_LABEL = /\d\s*(ml|cl|dl|l|fl\.?\s*oz)\b/i

/**
 * Is this food a drink although the catalogue measures it in grams? Many scanned products and all
 * of the USDA's drinks are per 100 g. Told by its name ("Ice Tea Peach", "Energy drink") or by a
 * portion that is stated as a volume ("500 ml", "8 fl oz").
 */
export function looksLikeDrink(name: string, servingLabels: string): boolean {
  const n = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  return DRINK_WORDS.test(n) || VOLUME_LABEL.test(servingLabels)
}

// What a drink known by its weight only holds: a gram of it taken as a millilitre.
function weighedMl(e: WaterEntry): number {
  const grams =
    e.equivalentUnit === 'g' && e.equivalentQuantity
      ? e.equivalentQuantity
      : e.unit === 'g'
        ? e.amount
        : e.unit === 'kg'
          ? e.amount * 1000
          : 0
  const labels = e.servingLabels ?? (e.snapshot?.servings ?? []).map(s => s.label).join(' ')
  return grams > 0 && looksLikeDrink(e.name ?? '', labels) ? grams : 0
}

/**
 * What an entry adds to the water goal, wherever it was logged. In the Drinks section everything
 * without alcohol counts. In a meal, anything logged as a liquid counts the same way (the can of
 * energy drink scanned with lunch, the glass of milk at breakfast), and so does a drink the
 * catalogue only knows by weight. What is no drink at all (oil, cream, syrup, milk chocolate) is
 * left out by how much energy it packs, or by how light a cup of it is.
 */
export function waterMl(e: WaterEntry): number {
  if ((e.nutrients.alcohol ?? 0) > 0) return 0
  const ml = volumeMl(e) || weighedMl(e)
  if (ml <= 0) return 0
  if (e.mealSlot === DRINKS_SLOT) return ml
  if ((e.snapshot?.density ?? 1) < DRINK_MIN_DENSITY) return 0
  return (e.nutrients.energy ?? 0) / ml > DRINK_MAX_KCAL_PER_ML ? 0 : ml
}
