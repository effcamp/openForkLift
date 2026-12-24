// What the serving on an Open Food Facts label is measured in, and what the product's values are for.
//
// A can in grams often has its serving in millilitres ("1/2 cup (125 ml)"), and sometimes the other way
// round. Open Food Facts keeps values per 100, and works them out from the serving when that is what was
// typed: 110 kcal in 125 ml are stored as 88. Those are per 100 ml, whatever the pack is weighed in, while
// values typed per 100 g stay per 100 g. The "per 100g" it answers with says neither: checked on
// 2026-12-24, it stood on a hummus typed as 80 kcal in 30 ml (266.666666666667). So the numbers are asked.
//
// Used as a product comes in (off.ts), and for those stored before (jobs/import/fix-servings.ts): all it
// needs is kept with a food.
import type { NutrientFlags, NutrientMap } from '@/lib/nutrients/registry'
import type { Serving } from '@/lib/nutrients/calc'

type Unit = 'g' | 'ml'

const TO_BASE: Record<string, [Unit, number]> = {
  g: ['g', 1], gr: ['g', 1], gm: ['g', 1], gram: ['g', 1], gramme: ['g', 1], kg: ['g', 1000],
  ml: ['ml', 1], cl: ['ml', 10], dl: ['ml', 100], l: ['ml', 1000], liter: ['ml', 1000], litre: ['ml', 1000],
}
const MEASURE = /(?<![\d.,]|\d\/)(\d+(?:[.,]\d+)?)\s*(kg|grammes?|grams?|gr|gm|g|ml|cl|dl|lit(?:re|er)s?|l)(?![\p{L}])/giu

/** The weights and volumes a text states, in g and ml. */
export function measuresIn(text: string): { quantity: number; unit: Unit }[] {
  return [...text.matchAll(MEASURE)].flatMap(([, n = '', word = '']) => {
    const u = word.toLowerCase()
    const base = TO_BASE[u] ?? TO_BASE[u.replace(/s$/, '')]
    const quantity = Number(n.replace(',', '.')) * (base?.[1] ?? 0)
    return base && quantity > 0 ? [{ quantity, unit: base[0] }] : []
  })
}

/** Whether what a pack holds is stated as a volume. */
export const saysVolume = (text: string): boolean => /\d\s*fl\.?\s*oz\b/i.test(text) || measuresIn(text).some((m) => m.unit === 'ml')

/** Said of what is added to it or what becomes of it, not of the food: "54 g plus 125 ml skim milk", "60 g (250 ml préparé)", "45 g dry, 175 ml cooked". */
const WITH_MORE = /(?<!\p{L})(plus|with|avec|prepared|préparée?s?|makes?|yields?|donne|cooked|cuite?s?|dry|sec|sèche?s?|reconstitu\p{L}*|water|eau|milk|lait|tea ?bag|sachet)(?!\p{L})|\+/iu

/** Grams per ml, when the label gives its serving both ways: "1/2 cup (125 ml) (87 g)". */
export function densityFromLabel(label: string): number | null {
  if (WITH_MORE.test(label)) return null
  const all = measuresIn(label)
  const one = (unit: Unit) => new Set(all.filter((m) => m.unit === unit).map((m) => m.quantity))
  const [g, ml] = [one('g'), one('ml')]
  if (g.size !== 1 || ml.size !== 1) return null // two sizes: which goes with which is not said
  const d = [...g][0] / [...ml][0]
  return d >= 0.15 && d <= 2 ? Math.round(d * 1000) / 1000 : null
}

/** What `quantity` counts on this label; null when its text does not say. */
function unitOnLabel(label: string, quantity: number): Unit | 'either' | null {
  const all = measuresIn(label)
  const units = new Set(all.filter((m) => Math.abs(m.quantity - quantity) < 0.51).map((m) => m.unit))
  if (units.size === 2) return 'either'
  return [...units][0] ?? null
}

const LABEL_VALUES = ['energy', 'protein', 'fat', 'carbohydrate'] as const
const near = (v: number, step: number) => Math.abs(v - Math.round(v / step) * step) < 0.02

/**
 * Whether values per 100 were worked out from a serving of this size: as they stand they are no numbers a
 * label prints (266.67, or 4.8 beside 18.4), and for the serving they are.
 */
export function workedOutFrom(n: NutrientMap, size: number, flags: NutrientFlags = {}): boolean {
  // energy worked out from kJ has decimals of its own, whatever was typed
  const values = LABEL_VALUES.flatMap((k) => (flags[k] === 'derived' ? [] : (n[k] ?? [])))
  const each = values.map((v) => (v * size) / 100)
  // thirds and sevenths nobody types; the serving's own may have a decimal
  const long = values.some((v) => Math.abs(v * 100 - Math.round(v * 100)) > 0.01)
  if (long && each.every((v) => near(v, 0.1))) return true
  return values.length > 1 && each.every((v) => near(v, 0.5)) && !values.every((v) => near(v, 0.5))
}

/** So little energy that it is a drink ready to drink (tea, coffee), also when the pack weighs its leaves or beans. */
const NEXT_TO_NOTHING = 10
/** A glass or more of something this thin is as heavy as water: "g" on a carton of milk is as good as ml. */
const LIKE_WATER = { size: 200, energy: 100 }

function valuesPer(unit: Unit, { quantity, pack, nutrients, flags, per }: LabelFacts & { quantity: number }): Unit {
  if (unit === pack || per === 'serving') return unit
  // a pack in ml with a serving in g ("355 ml", "1 tbsp (14 g)"): its label goes by weight
  if (unit === 'g') return unit
  return (nutrients.energy ?? Infinity) <= NEXT_TO_NOTHING || workedOutFrom(nutrients, quantity, flags) ? unit : pack
}

export interface LabelFacts {
  /** the serving as the label has it, and its size */
  label: string
  quantity: number | null
  /** the unit of that size, when the source says it */
  unit?: Unit | null
  /** what the pack is measured in */
  pack: Unit
  /** the values per 100 */
  nutrients: NutrientMap
  flags?: NutrientFlags
  /** what they are per, where that is known for certain: 100 ml, or worked out from the serving */
  per?: 'ml' | 'serving' | null
}

export interface FittedServing {
  basisUnit: Unit
  servings: Serving[]
  /** null when the serving can't be worked out: nobody said what it weighs */
  defaultServingId: string | null
  density: number | null
}

/** The serving in the unit its label gives, and whether the values per 100 are of grams or of millilitres. */
export function fitServing({ label, quantity, unit: said, pack, nutrients, flags, per }: LabelFacts): FittedServing {
  if (!quantity || quantity <= 0) return { basisUnit: per === 'ml' ? 'ml' : pack, servings: [], defaultServingId: null, density: null }
  const read = unitOnLabel(label, quantity)
  let unit = read === 'either' || read === null ? (said ?? pack) : read
  if (unit === 'g' && pack === 'ml' && quantity >= LIKE_WATER.size && (nutrients.energy ?? Infinity) <= LIKE_WATER.energy) unit = 'ml'
  const density = densityFromLabel(label)
  const basisUnit = per === 'ml' ? 'ml' : valuesPer(unit, { label, quantity, pack, nutrients, flags, per })
  const fits = unit === basisUnit || density !== null
  return {
    basisUnit,
    servings: [{ id: 'serving', label: (label || `${quantity} ${unit}`).slice(0, 80), quantity, unit }],
    defaultServingId: fits ? 'serving' : null,
    density,
  }
}
