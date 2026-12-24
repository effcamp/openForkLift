// How much of a food, in which unit, and what that amount holds. A port of nutrition's
// lib/nutrients/calc.ts (resolveToBasis, scaling) and components/units.ts (the units to offer,
// where an amount starts), so the amount sheet can show the numbers before anything is logged.
// The server works the entry out again on its own when it is logged; this is only the preview.
// With imperial amounts (Settings → Food, core/food-prefs.ts) ounces, cups and spoons come first and
// a new food starts at 3.5 oz or 8 fl oz; the server takes every one of these units.
import { t } from '@forklift/core/i18n'
import { foodPrefs } from '@forklift/core/food-prefs'
import { VOLUME_UNITS } from '@forklift/core/water'
import type { NutrientMap, NutritionBasis, Food, EntrySnapshot } from '@forklift/contract/food/types'

export interface UnitOption {
  value: string
  label: string
}

const MASS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 }
const VOL: Record<string, number> = VOLUME_UNITS

/** Whether amounts are offered in imperial units: the person's setting, unless a caller says. */
const imperialNow = (): boolean => foodPrefs().unitSystem === 'imperial'

/** A measure's name as it reads ("fl oz", "tbsp"); the rest are their own symbols. */
const UNIT_NAMES: Record<string, () => string> = {
  fl_oz: () => 'fl oz',
  cup: () => t('cup'),
  tbsp: () => t('tbsp'),
  tsp: () => t('tsp')
}
export const unitName = (u: string): string => (UNIT_NAMES[u] ?? (() => u))()

const round1 = (n: number) => Math.round(n * 10) / 10

/** A catalogue food or an entry's snapshot as the basis the maths works from. */
export function basisOf(f: Food | EntrySnapshot): NutritionBasis {
  if ('id' in f) {
    return {
      basisUnit: f.basisUnit,
      nutrients: f.nutrients,
      density: f.density,
      servings: f.servings,
      defaultServingId: f.defaultServingId,
      packageQuantity: f.packageQuantity && f.packageUnit ? { quantity: f.packageQuantity, unit: f.packageUnit } : null
    }
  }
  return {
    basisUnit: f.basisUnit,
    nutrients: f.nutrients,
    density: f.density ?? null,
    servings: f.servings ?? [],
    defaultServingId: f.defaultServingId ?? null,
    packageQuantity: f.packageQuantity ?? null
  }
}

/** The amount in the food's basis unit (g, ml or servings), or null when it cannot be worked out. */
export function toBasis(b: NutritionBasis, amount: number, unit: string): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  if (unit === 'serving' || unit.startsWith('serving:')) return servingsToBasis(b, amount, unit)
  if (unit === 'package') {
    if (!b.packageQuantity) return null
    const one = toBasis(b, b.packageQuantity.quantity, b.packageQuantity.unit)
    return one == null ? null : amount * one
  }
  return measureToBasis(b, amount, unit)
}

// So many of a portion, `serving` for the default one or `serving:<id>`.
function servingsToBasis(b: NutritionBasis, amount: number, unit: string): number | null {
  const list = b.servings ?? []
  const id = unit.includes(':') ? unit.slice(8) : null
  const s = id ? list.find(x => x.id === id) : (list.find(x => x.id === b.defaultServingId) ?? list[0])
  if (!s) return null
  if (s.unit === 'serving') return b.basisUnit === 'serving' ? amount * s.quantity : null
  const one = toBasis(b, s.quantity, s.unit)
  return one == null ? null : amount * one
}

// A weight or a volume, through the density or a portion that states one where the basis differs.
function measureToBasis(b: NutritionBasis, amount: number, unit: string): number | null {
  const grams = MASS[unit] ? amount * MASS[unit] : null
  const ml = VOL[unit] ? amount * VOL[unit] : null
  if (grams == null && ml == null) return null
  const d = b.density && b.density > 0 ? b.density : null
  if (b.basisUnit === 'g') return grams ?? (d ? ml! * d : null)
  if (b.basisUnit === 'ml') return ml ?? (d ? grams! / d : null)
  // nutrients per serving: through a serving that states a weight or a volume
  const sv = (b.servings ?? []).find(s => (grams != null ? s.unit === 'g' : s.unit === 'ml') && s.quantity > 0)
  return sv ? (grams ?? ml!) / sv.quantity : null
}

/** What this amount holds; unknown nutrients stay unknown. null when the amount cannot be worked out. */
export function nutrientsFor(b: NutritionBasis, amount: number, unit: string): NutrientMap | null {
  const q = toBasis(b, amount, unit)
  if (q == null) return null
  const factor = q / (b.basisUnit === 'serving' ? 1 : 100)
  const out: NutrientMap = {}
  for (const [code, v] of Object.entries(b.nutrients)) if (typeof v === 'number') out[code] = v * factor
  return out
}

/** A quick entry's one portion is called "entry" in the diary's data; people read "serving". */
const servingName = (label: string): string => (label === 'entry' ? t('serving') : label)

/** "1 cup (240 ml)": a portion with its size, said once when its own name already says it, as a label's often does. */
export function portionLabel(label: string, quantity: number, unit: string): string {
  if (unit === 'serving') return servingName(label)
  const said = label.matchAll(/(\d+(?:[.,]\d+)?)\s*([a-z]+)/gi)
  for (const [, n = '', u = ''] of said)
    if (u.toLowerCase() === unit && round1(Number(n.replace(',', '.'))) === round1(quantity)) return label
  return `${label} (${round1(quantity)} ${unit})`
}

// Whether an amount in `unit` (g or ml) works out for this food: its own basis, the other one
// through its density, or a portion that states one.
const measurable = (b: NutritionBasis, unit: 'g' | 'ml', other: 'g' | 'ml'): boolean =>
  b.basisUnit === unit ||
  (b.basisUnit === other && !!b.density) ||
  (b.basisUnit === 'serving' && (b.servings ?? []).some(s => s.unit === unit))

/**
 * Whether an amount in this unit only needs somebody to say what a volume of the food weighs: ml or a cup of
 * a food in grams, grams of one in ml, or a portion that is one of those.
 */
export function needsWeight(b: NutritionBasis, unit: string): boolean {
  if (b.basisUnit === 'serving' || b.density) return false
  const dim = toBase(b, 1, unit)?.dim
  return !!dim && dim !== 'serving' && dim !== b.basisUnit
}

/** The units to offer for a food: its own portions, the package, then weight and volume where they work. */
export function unitOptions(b: NutritionBasis, imperial: boolean = imperialNow()): UnitOption[] {
  const own: UnitOption[] = (b.servings ?? []).map(s => ({
    value: `serving:${s.id}`,
    label: portionLabel(s.label, s.quantity, s.unit)
  }))
  if (b.packageQuantity)
    own.push({
      value: 'package',
      label: `${t('package')} (${round1(b.packageQuantity.quantity)} ${b.packageQuantity.unit})`
    })
  const mass = measurable(b, 'g', 'ml')
  const vol = measurable(b, 'ml', 'g')
  const measures: UnitOption[] = []
  // metric stays with grams and litres, and cups and spoons once it is known what they weigh; imperial puts ounces, cups and spoons first and keeps g and ml
  const massUnits = (imperial ? ['oz', 'lb', 'g'] : ['g', 'kg']).map(u => ({ value: u, label: unitName(u) }))
  const cups = b.density ? ['cup', 'tbsp', 'tsp'] : []
  const metric = b.basisUnit === 'g' ? ['ml', ...cups] : ['ml', 'l', ...cups]
  const volUnits = (imperial ? ['fl_oz', 'cup', 'tbsp', 'tsp', 'ml'] : metric).map(u => ({
    value: u,
    label: unitName(u)
  }))
  if (b.basisUnit === 'ml') {
    measures.push(...volUnits)
    if (mass) measures.push(...massUnits)
  } else {
    if (mass) measures.push(...massUnits)
    if (vol) measures.push(...volUnits)
  }
  return b.basisUnit === 'serving' ? [...own, ...measures] : [...measures, ...own]
}

/** "1 egg", "1 medium banana": one countable piece, not a measure or a reference serving. */
export function isPiece(label: string): boolean {
  const l = label.trim().toLowerCase()
  if (!/^1\s/.test(l)) return false
  return !/\b(cup|cups|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|fl|lb|pounds?|g|grams?|kg|ml|l|liters?|litres?|quarts?|pints?|reference|serving|nlea|container|package|pkg|can|bottle|portion|scoop)\b/.test(
    l
  )
}

/**
 * Where the amount starts for a food never logged before: the product's own label serving, one
 * piece where the catalogue counts in pieces (an egg, a banana), else 100 g or ml. A catalogue's
 * generic portion ("1 cup", "1 reference serving") is never the default: people who train weigh.
 */
export function defaultAmount(b: NutritionBasis, imperial: boolean = imperialNow()): { amount: number; unit: string } {
  const list = b.servings ?? []
  const s = b.defaultServingId ? list.find(x => x.id === b.defaultServingId) : undefined
  const catalogue = s && (/^p\d+$/.test(s.id) || /\breference serving\b/i.test(s.label))
  // one that nobody weighed yet can't be worked out
  if (s && !catalogue && !needsWeight(b, `serving:${s.id}`)) return { amount: 1, unit: `serving:${s.id}` }
  const piece = list.find(x => /^p\d+$/.test(x.id) && isPiece(x.label))
  if (piece) return { amount: 1, unit: `serving:${piece.id}` }
  if (b.basisUnit === 'serving' && list[0]) return { amount: 1, unit: `serving:${list[0].id}` }
  if (b.basisUnit === 'ml') return imperial ? { amount: 8, unit: 'fl_oz' } : { amount: 100, unit: 'ml' }
  return imperial ? { amount: 3.5, unit: 'oz' } : { amount: 100, unit: 'g' }
}

/** Rounded the way a person would type it: whole grams, quarter servings, one decimal for the rest. */
export function niceAmount(v: number, unit: string): number {
  if (unit === 'g' || unit === 'ml') return Math.max(1, Math.round(v))
  if (unit.startsWith('serving:') || unit === 'package') return Math.max(0.25, Math.round(v * 4) / 4)
  return Math.max(0.1, Math.round(v * 10) / 10)
}

/** In g, ml or servings, the dimension it is measured in; null when it cannot be told. */
function toBase(b: NutritionBasis, amount: number, unit: string): { q: number; dim: 'g' | 'ml' | 'serving' } | null {
  if (unit.startsWith('serving:')) {
    const s = (b.servings ?? []).find(x => `serving:${x.id}` === unit)
    return s ? { q: s.quantity * amount, dim: s.unit } : null
  }
  if (unit === 'package' && b.packageQuantity)
    return { q: b.packageQuantity.quantity * amount, dim: b.packageQuantity.unit }
  if (MASS[unit]) return { q: MASS[unit] * amount, dim: 'g' }
  if (VOL[unit]) return { q: VOL[unit] * amount, dim: 'ml' }
  return null
}

/**
 * The amount in grams or millilitres ("1 scoop" is 32 g), rounded to a tenth; null when the amount
 * is not a weight or a volume (a serving of a food that never says what one weighs).
 */
export function equivalentOf(
  b: NutritionBasis,
  amount: number,
  unit: string
): { quantity: number; unit: 'g' | 'ml' } | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  const base = toBase(b, amount, unit)
  if (!base || base.dim === 'serving') return null
  return { quantity: round1(base.q), unit: base.dim }
}

/** The same quantity in another unit (115 g of banana is 1 banana); the new unit's start when they do not relate. */
export function convertAmount(b: NutritionBasis, amount: number | null, from: string, to: string): number {
  const fallback = () =>
    to.startsWith('serving:') || to === 'package'
      ? 1
      : to === 'g' || to === 'ml'
        ? 100
        : to === 'kg' || to === 'l'
          ? 0.1
          : to === 'oz' || to === 'fl_oz'
            ? 4
            : 1
  if (!amount) return fallback()
  const base = toBase(b, amount, from)
  const one = toBase(b, 1, to)
  if (!base || !one) return fallback()
  let q = base.q
  if (base.dim !== one.dim) {
    if (base.dim === 'serving' || one.dim === 'serving' || !b.density) return fallback()
    q = base.dim === 'g' ? q / b.density : q * b.density // density is g per ml
  }
  return niceAmount(q / one.q, to)
}

/** An entry's amount as it reads in a list: "115 g", "1 × 1 Banana Peeled", "2 × package". */
export function amountLabel(
  b: NutritionBasis,
  amount: number,
  unit: string,
  fmt: (n: number) => string = String
): string {
  const n = fmt(Math.round(amount * 100) / 100)
  if (unit.startsWith('serving:')) {
    const s = (b.servings ?? []).find(x => `serving:${x.id}` === unit)
    return `${n} × ${s ? servingName(s.label) : t('serving')}`
  }
  if (unit === 'serving') return `${n} × ${t('serving')}`
  if (unit === 'package') return `${n} × ${t('package')}`
  return `${n} ${unitName(unit)}`
}
