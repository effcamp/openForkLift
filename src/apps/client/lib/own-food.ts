// A food of your own, as a form and as what the server takes (nutrition's contribute page and
// contributionSchema, src/packages/food/modules/foods/service.ts). Typed as the label prints it:
// per 100 g or 100 ml, or per serving, which is turned into per 100 on save. A field left empty
// stays unknown, never zero. Canadian and US labels state sodium in mg, as the catalogue keeps it
// (a European label's salt in g is sodium × 2.5).
import type { Food, OwnFoodBody } from '@forklift/contract/food/types'
import type { LabelReading } from './label-parse.ts'

/** The label's lines, in the order a Canadian or US label prints them. */
export const LABEL_FIELDS = [
  { key: 'energy', unit: 'kcal' },
  { key: 'fat', unit: 'g' },
  { key: 'saturated_fat', unit: 'g' },
  { key: 'trans_fat', unit: 'g' },
  { key: 'carbohydrate', unit: 'g' },
  { key: 'fibre', unit: 'g' },
  { key: 'sugars', unit: 'g' },
  { key: 'protein', unit: 'g' },
  { key: 'cholesterol', unit: 'mg' },
  { key: 'sodium', unit: 'mg' },
  { key: 'potassium', unit: 'mg' },
  { key: 'calcium', unit: 'mg' },
  { key: 'iron', unit: 'mg' }
] as const

export type LabelKey = (typeof LABEL_FIELDS)[number]['key']

export interface OwnFoodForm {
  name: string
  brand: string
  category: string
  basisUnit: 'g' | 'ml'
  /** what the values are for: 100 g or ml, or one serving of servingSize */
  per: '100' | 'serving'
  values: Partial<Record<LabelKey, number | null>>
  servingLabel: string
  servingSize: number | null
  packageSize: number | null
  /** digits as typed; a scan of an unknown code fills it in (views/FoodBarcode.tsx) */
  barcode: string | null
}

export function emptyForm(name = ''): OwnFoodForm {
  return {
    name,
    brand: '',
    category: '',
    basisUnit: 'g',
    per: '100',
    values: {},
    servingLabel: '',
    servingSize: null,
    packageSize: null,
    barcode: null
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The portion the form shows. Its size is typed in the food's own unit, so "1/2 cup (125 ml)" of a food in
 * grams is not it: as 125 g it would be another amount. It stays with the food, beside the form.
 */
const shownServing = (f: Food) => f.servings?.find(s => s.unit === f.basisUnit)

/** The form filled with a food you added, its values per 100 as stored. */
export function formFromFood(f: Food): OwnFoodForm {
  const values: OwnFoodForm['values'] = {}
  for (const { key } of LABEL_FIELDS) {
    const n = f.nutrients[key]
    values[key] = typeof n === 'number' ? round2(n) : null
  }
  // the catalogue has some per serving only, whose size it does not know: that is asked for
  const perServing = f.basisUnit === 'serving'
  const s = shownServing(f)
  return {
    name: f.name,
    brand: f.brand ?? '',
    category: f.category ?? '',
    basisUnit: f.basisUnit === 'ml' ? 'ml' : 'g',
    per: perServing ? 'serving' : '100',
    values,
    servingLabel: s?.label.slice(0, 80) ?? '',
    servingSize: perServing ? null : (s?.quantity ?? null),
    packageSize: f.packageQuantity ?? null,
    barcode: f.barcode ?? null
  }
}

/** What stops the form from being saved: no name, no energy, or values per serving without its size. */
export function formProblem(f: OwnFoodForm): 'name' | 'energy' | 'serving' | null {
  if (!f.name.trim()) return 'name'
  if (typeof f.values.energy !== 'number') return 'energy'
  if (f.per === 'serving' && !(f.servingSize && f.servingSize > 0)) return 'serving'
  return null
}

const ON_FORM = new Set<string>(LABEL_FIELDS.map(f => f.key))
/** What a food had that the form does not show (vitamins, its other portions), while that still fits. */
function besides(f: OwnFoodForm, was: Food | undefined): Pick<OwnFoodBody, 'nutrients' | 'servings'> {
  const nutrients: Record<string, number> = {}
  // known per serving, whose size was asked for
  const k = was?.basisUnit === 'serving' ? 100 / (f.servingSize ?? 0) : 1
  if (!was || !Number.isFinite(k) || (k === 1 && was.basisUnit !== f.basisUnit)) return { nutrients, servings: [] }
  for (const [code, n] of Object.entries(was.nutrients))
    if (!ON_FORM.has(code) && typeof n === 'number') nutrients[code] = n * k
  const shown = was.basisUnit === 'serving' ? was.servings.find(s => s.unit !== 'serving') : shownServing(was)
  const size = (s: { quantity: number; unit: string }) => s.quantity === f.servingSize && s.unit === f.basisUnit
  const servings = was.servings
    .filter(s => s.unit !== 'serving' && s !== shown && !size(s))
    .map(s => ({ label: s.label.slice(0, 80), quantity: s.quantity, unit: s.unit as 'g' | 'ml' }))
  return { nutrients, servings: servings.slice(0, 9) }
}

/**
 * The body for POST or PUT /foods. `servingWord` names a serving the person left unnamed. `was` is the
 * food the form was filled with: what the form does not show of it stays.
 */
export function bodyFromForm(f: OwnFoodForm, servingWord: string, was?: Food): OwnFoodBody {
  const k = f.per === 'serving' && f.servingSize ? 100 / f.servingSize : 1
  const other = besides(f, was)
  const nutrients = { ...other.nutrients }
  for (const { key } of LABEL_FIELDS) {
    const raw = f.values[key]
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) continue
    const exact = was?.basisUnit === f.basisUnit ? was.nutrients[key] : null
    // shown rounded, and left as it was
    nutrients[key] = k === 1 && typeof exact === 'number' && round2(exact) === raw ? exact : raw * k
  }
  const size = f.servingSize && f.servingSize > 0 ? f.servingSize : null
  return {
    name: f.name.trim(),
    brand: f.brand.trim() || null,
    category: f.category.trim() || null,
    barcode: f.barcode,
    basisUnit: f.basisUnit,
    nutrients,
    servings: [
      ...(size ? [{ label: f.servingLabel.trim() || servingWord, quantity: size, unit: f.basisUnit }] : []),
      ...other.servings
    ],
    packageQuantity: f.packageSize && f.packageSize > 0 ? f.packageSize : null
  }
}

/** The form with a photographed label's values in place of its own; what a label does not say
 *  (name, brand, barcode) stays. A line the label had but could not be read is left empty; a serving
 *  known before stays then, and is to be looked at (`doubtsOf`). */
export function formFromLabel(f: OwnFoodForm, r: LabelReading): OwnFoodForm {
  const values: OwnFoodForm['values'] = {}
  for (const { key } of LABEL_FIELDS) values[key] = r.values[key] ?? null
  return {
    ...f,
    per: 'serving',
    values,
    basisUnit: r.serving?.unit ?? f.basisUnit,
    servingSize: r.serving?.size ?? f.servingSize,
    servingLabel: r.serving?.label ?? f.servingLabel
  }
}
/** What to look at once a label is read into the form. */
export const doubtsOf = (f: OwnFoodForm, r: LabelReading): LabelReading['check'] =>
  r.serving || !f.servingSize ? r.check : [...r.check, 'serving']
