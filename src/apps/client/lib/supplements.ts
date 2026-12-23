// The supplement stack read back for the screens (nutrition's supplements page and Today's
// supplements card): which doses are due, which one a tap on
// "Take" counts as, a schedule from the form, what a label line's amount means, and a product of
// your own from its label. Pure, so the rules have tests beside them. Which doses are due on a day
// is the server's answer (GET /stack?date=); this only orders and groups it.
import type {
  Compound,
  Intake,
  StackItem,
  StackSchedule,
  SupplementBody,
  SupplementCategory,
  SupplementForm,
  SupplementIngredient
} from '@forklift/contract/food/types'
import type { SupplementLine, SupplementReading } from './supplement-parse.ts'

export const CATEGORIES: SupplementCategory[] = [
  'creatine',
  'protein',
  'preworkout',
  'electrolyte',
  'vitamin',
  'mineral',
  'multivitamin',
  'omega3',
  'other'
]
export const FORMS: SupplementForm[] = ['powder', 'capsule', 'tablet', 'softgel', 'liquid', 'gummy', 'other']
/** Units a label line is given in. */
export const AMOUNT_UNITS = ['g', 'mg', 'µg', 'IU', 'kcal']
/** Units a serving is often given in; any other word works too. */
export const SERVING_UNITS = ['capsule', 'tablet', 'softgel', 'scoop', 'g', 'ml', 'gummy']
/** The week from Monday, as the day chips show it (0 = Sunday). */
export const WEEK = [1, 2, 3, 4, 5, 6, 0]

export interface Dose {
  item: StackItem
  time: string
  servings: number
  taken: boolean
  /** what was taken for it, also when that was at a time it had before; an older server does not say */
  intakeId?: string
}

/** Every dose due on the day, by time of day, then by name. */
export function dueDoses(items: StackItem[]): Dose[] {
  return items
    .flatMap(item => item.today.doses.map(d => ({ item, ...d })))
    .sort((a, b) => a.time.localeCompare(b.time) || a.item.supplement.name.localeCompare(b.item.supplement.name))
}

/** Doses by time of day, so a morning stack can be taken in one tap. */
export function dosesByTime(doses: Dose[]): { time: string; doses: Dose[] }[] {
  const out: { time: string; doses: Dose[] }[] = []
  for (const d of doses) {
    const g = out.find(x => x.time === d.time)
    if (g) g.doses.push(d)
    else out.push({ time: d.time, doses: [d] })
  }
  return out
}

/** The day with the next one to take on top: the doses still open, then those taken, each in the order of dueDoses (#546). */
export function nextFirst(items: StackItem[], intakes: Intake[]): { open: Dose[]; taken: Dose[] } {
  const doses = dueDoses(items)
  const isTaken = (d: Dose) => d.taken || intakeOf(d, intakes) !== undefined
  return { open: doses.filter(d => !isTaken(d)), taken: doses.filter(isTaken) }
}

/** How many of the day's doses are taken, of how many due. */
export function doseCount(items: StackItem[]): { due: number; taken: number } {
  const all = items.flatMap(i => i.today.doses)
  return { due: all.length, taken: all.filter(d => d.taken).length }
}

/**
 * What a tap on "Take" outside a dose logs: the usual servings, counted as the next scheduled dose
 * of the day that is still open (so the schedule shows it taken), or as an extra one when none is.
 */
export function nextTake(item: StackItem): { scheduledTime: string | null; servings: number } {
  return { scheduledTime: item.today.doses.find(d => !d.taken)?.time ?? null, servings: item.schedule?.servings ?? 1 }
}

/** A schedule from the form: times sorted and once each, days once each; none without a time. */
export function scheduleFrom(times: string[], days: number[], servings: number | null): StackSchedule | null {
  const ts = [...new Set(times.filter(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))].sort()
  if (!ts.length) return null
  const ds = [...new Set(days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  return { times: ts, days: ds.length === 7 ? [] : ds, servings: servings && servings > 0 ? servings : 1 }
}

/** A day chip pressed: on or off; turning on the last missing day means every day (an empty list). */
export function toggleDay(days: number[], d: number): number[] {
  const next = days.includes(d) ? days.filter(x => x !== d) : [...days, d]
  return next.length === 7 ? [] : next
}

/** What "Add time" starts from: the first usual time of day the list does not have yet. */
export function nextTime(times: string[]): string {
  return ['08:00', '12:00', '18:00', '21:00'].find(t => !times.includes(t)) ?? ''
}

/** The dose as it was taken, once it is. */
export const intakeOf = (d: Dose, intakes: Intake[]): Intake | undefined =>
  intakes.find(i =>
    d.intakeId ? i.id === d.intakeId : i.supplementId === d.item.supplementId && i.scheduledTime === d.time
  )

/** What was taken outside the schedule, oldest first: no row of the day's doses shows these. */
export function extraIntakes(intakes: Intake[], doses: Dose[]): Intake[] {
  const shown = new Set(doses.map(d => intakeOf(d, intakes)?.id))
  return intakes.filter(i => !shown.has(i.id)).sort((a, b) => a.takenAt.localeCompare(b.takenAt))
}

/** Whether taking it adds anything to the day's totals: an amount of a nutrient the server can count. */
export const addsToTotals = (s: { ingredients: SupplementIngredient[] }): boolean =>
  s.ingredients.some(i => i.nutrientCode && i.elementalAmount != null)

/**
 * What the amount of a label line means for the day's totals:
 * - 'declared' or 'calculated': it counts, as the nutrient itself (a calculated one from an exact compound)
 * - 'compound-known': a compound weight with its elemental amount worked out exactly
 * - 'compound-unknown': a compound weight of a form the app cannot convert, so it does not count
 * - 'not-counted': an ingredient that is not a nutrient (creatine, a herb), or one without an amount
 */
export type LineMeaning = 'declared' | 'calculated' | 'compound-known' | 'compound-unknown' | 'not-counted'

export function lineMeaning(i: SupplementIngredient): LineMeaning {
  if (i.amountBasis === 'compound')
    return i.nutrientCode && i.elementalAmount != null ? 'compound-known' : 'compound-unknown'
  if (i.amountBasis === 'nutrient' && i.nutrientCode && i.elementalAmount != null)
    return i.elementalSource === 'calculated' ? 'calculated' : 'declared'
  return 'not-counted'
}

/** A preview of the elemental amount while a compound weight is typed; the server works out the stored one. */
export function elementalPreview(amount: number | null, unit: string, c: Compound | undefined): number | null {
  if (amount == null || !c || !['g', 'mg', 'µg'].includes(unit)) return null
  return amount * c.fraction
}

/** One label line as the form holds it. */
export interface IngredientRow {
  key: string
  name: string
  amount: number | null
  unit: string
  amountBasis: SupplementIngredient['amountBasis']
  nutrientCode: string
  compoundId: string
}

export interface SupplementFormValues {
  brand: string
  name: string
  category: SupplementCategory
  form: SupplementForm
  servingQuantity: number | null
  servingUnit: string
  servingWeightG: number | null
  barcode: string
  ingredients: IngredientRow[]
}

let rowSeq = 0
export const blankRow = (): IngredientRow => ({
  key: `r${++rowSeq}`,
  name: '',
  amount: null,
  unit: 'mg',
  amountBasis: 'nutrient',
  nutrientCode: '',
  compoundId: ''
})

export function emptySupplementForm(name = ''): SupplementFormValues {
  return {
    brand: '',
    name,
    category: 'other',
    form: 'capsule',
    servingQuantity: 1,
    servingUnit: 'capsule',
    servingWeightG: null,
    barcode: '',
    ingredients: [blankRow()]
  }
}

/** The form filled from a product of your own. The server keeps a chemical form by its name. */
export function formFromSupplement(
  s: {
    brand: string | null
    name: string
    category: SupplementCategory
    form: SupplementForm
    servingQuantity: number
    servingUnit: string
    servingWeightG: number | null
    barcode: string | null
    ingredients: SupplementIngredient[]
  },
  compounds: Compound[]
): SupplementFormValues {
  return {
    brand: s.brand ?? '',
    name: s.name,
    category: s.category,
    form: s.form,
    servingQuantity: s.servingQuantity,
    servingUnit: s.servingUnit,
    servingWeightG: s.servingWeightG,
    barcode: s.barcode ?? '',
    ingredients: s.ingredients.length
      ? s.ingredients.map(i => ({
          ...blankRow(),
          name: i.name,
          amount: i.amount,
          unit: i.unit ?? 'mg',
          amountBasis: i.amountBasis,
          nutrientCode: i.amountBasis === 'nutrient' ? (i.nutrientCode ?? '') : '',
          compoundId: i.amountBasis === 'compound' ? (compounds.find(c => c.name === i.form)?.id ?? '') : ''
        }))
      : [blankRow()]
  }
}

// A nutrient by the names labels print, without what is in brackets: "Vitamin D3 (cholecalciferol)".
// The same names as the server's guessNutrientCode, with French ones for Canadian labels.
const NUTRIENT_NAMES: [RegExp, string][] = [
  [/^calories$|^energy$/, 'energy'],
  [/^(total )?(fat|lipides)$/, 'fat'],
  [/^(total )?(carbohydrates?|glucides)$/, 'carbohydrate'],
  [/^(total )?(sugars?|sucres)$/, 'sugars'],
  [/^(dietary )?(fib(er|re)|fibres)$/, 'fibre'],
  [/^(total )?(proteins?|proteines)$/, 'protein'],
  [
    /^(sodium|potassium|calcium|magnesium|phosphorus|iron|zinc|copper|manganese|selenium|iodine|caffeine|creatine)$/,
    ''
  ],
  [/^(thiamine?|vitamine? b1)$/, 'vitamin_b1'],
  [/^(riboflavine?|vitamine? b2)$/, 'vitamin_b2'],
  [/^(niacin(amide)?|vitamine? b3)$/, 'vitamin_b3'],
  [/^(pantothenic acid|vitamine? b5)$/, 'vitamin_b5'],
  [/^(biotine?|vitamine? b7)$/, 'vitamin_b7'],
  [/^(folate|folic acid|vitamine? b9)$/, 'vitamin_b9'],
  [/^vitamine? (b6|b12|a|c|e)$/, 'vitamin_'],
  [/^vitamine? d[23]?$/, 'vitamin_d'],
  [/^vitamine? k[12]?$/, 'vitamin_k'],
  [/^(epa|eicosapentaenoic acid)$/, 'omega3_epa'],
  [/^(dha|docosahexaenoic acid)$/, 'omega3_dha']
]
const bare = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
/** "Magnesium citrate": the weight of a salt, not of the mineral in it. */
const SALT =
  /^(magnesium|zinc|calcium|iron|ferrous|potassium|sodium|creatine)\b.*\b(oxide|citrate|malate|(bis)?glycinate|chloride|carbonate|gluconate|picolinate|sulfate|sulphate|fumarate|phosphate|threonate|taurate|lactate|monohydrate|hydrochloride|hcl)\b/

/** The nutrient a label calls by this name, if the app knows it. */
export function nutrientNamed(label: string): string | null {
  const name = bare(label)
  const known = NUTRIENT_NAMES.find(([re]) => re.test(name))
  if (!known) return null
  return known[1] === '' ? name : known[1] === 'vitamin_' ? 'vitamin_' + name.split(' ')[1] : known[1]
}

/** The energy and macros, which have fields of their own on the form whatever the label was read as (#363). */
export const MACROS = [
  { code: 'energy', unit: 'kcal', name: 'Calories' },
  { code: 'protein', unit: 'g', name: 'Protein' },
  { code: 'carbohydrate', unit: 'g', name: 'Carbohydrate' },
  { code: 'fat', unit: 'g', name: 'Fat' }
] as const
export type MacroCode = (typeof MACROS)[number]['code']

const GRAMS: Record<string, number> = { g: 1, mg: 1e-3, µg: 1e-6 }
/** A macro's amount on this line, in its own unit. Null when the line is something else. */
function macroOn(r: IngredientRow, code: MacroCode): number | null {
  if (r.amountBasis !== 'nutrient' || r.nutrientCode !== code || r.amount == null) return null
  if (code === 'energy') return r.unit === 'kcal' ? r.amount : null
  const k = GRAMS[r.unit]
  return k === undefined ? null : Math.round(r.amount * k * 1000) / 1000
}
const MACRO_CODES = new Set<string>(MACROS.map(m => m.code))
/** Whether a line is shown by one of the macro fields instead of in the list. */
export const isMacroLine = (r: IngredientRow): boolean =>
  MACRO_CODES.has(r.nutrientCode) && macroOn(r, r.nutrientCode as MacroCode) != null

/** A macro as its field shows it. Of two lines for it the larger one, as the server counts it. */
export function macroOf(rows: IngredientRow[], code: MacroCode): number | null {
  const all = rows.map(r => macroOn(r, code)).filter(v => v != null)
  return all.length ? Math.max(...all) : null
}

/** The lines with a macro set from its field, or without it when the field is emptied. */
export function withMacro(rows: IngredientRow[], code: MacroCode, amount: number | null): IngredientRow[] {
  const i = MACROS.findIndex(m => m.code === code)
  const macro = MACROS[i] ?? MACROS[0]
  const others = rows.filter(r => macroOn(r, code) == null)
  if (amount == null) return others
  const was = rows.find(r => macroOn(r, code) != null)
  const row = { ...(was ?? { ...blankRow(), name: macro.name }), amount, unit: macro.unit, nutrientCode: code }
  // macros first, in the order labels have them
  const at = others.filter(r => isMacroLine(r) && MACROS.findIndex(m => m.code === r.nutrientCode) < i).length
  const macros = others.filter(isMacroLine)
  return [...macros.slice(0, at), row, ...macros.slice(at), ...others.filter(r => !isMacroLine(r))]
}

/** A line renamed: the nutrient follows the name until one is picked that the name does not say. */
export function renamed(r: IngredientRow, name: string): Partial<IngredientRow> {
  const follows = r.amountBasis === 'nutrient' && (r.nutrientCode === '' || r.nutrientCode === nutrientNamed(r.name))
  const code = follows ? nutrientNamed(name) : null
  // the macros have their own fields, and a line must not leave the list while it is typed in
  return follows ? { name, nutrientCode: code && !MACRO_CODES.has(code) ? code : '' } : { name }
}

/** A line read off a label as a row of the form: what its amount is goes by its name alone. */
function rowFromLabel(l: SupplementLine, compounds: Compound[]): IngredientRow {
  const name = bare(l.name)
  const row = { ...blankRow(), name: l.name.slice(0, 160), amount: l.amount, unit: l.unit }
  const compound = compounds.find(c => bare(c.name) === name)
  if (compound || SALT.test(name)) return { ...row, amountBasis: 'compound', compoundId: compound?.id ?? '' }
  const code = nutrientNamed(l.name)
  return code ? { ...row, nutrientCode: code } : { ...row, amountBasis: 'ingredient' }
}

const SERVED_AS: Record<string, SupplementForm> = {
  capsule: 'capsule',
  tablet: 'tablet',
  softgel: 'softgel',
  gummy: 'gummy',
  scoop: 'powder',
  g: 'powder',
  ml: 'liquid'
}

/** The form with what a photo of the label says; what was typed besides that stays. */
export function formFromSupplementLabel(
  f: SupplementFormValues,
  r: SupplementReading,
  compounds: Compound[]
): SupplementFormValues {
  return {
    ...f,
    ...(r.serving
      ? {
          servingQuantity: r.serving.quantity,
          servingUnit: r.serving.unit,
          servingWeightG: r.serving.weightG,
          form: SERVED_AS[r.serving.unit] ?? f.form
        }
      : {}),
    ingredients: r.lines.map(l => rowFromLabel(l, compounds))
  }
}

/** What is still missing before the form can be saved, or null when it can. */
export function formProblem(f: SupplementFormValues): 'name' | 'serving' | null {
  if (!f.name.trim()) return 'name'
  if (!f.servingQuantity || f.servingQuantity <= 0) return 'serving'
  return null
}

/** The body the server takes: empty lines dropped, a unit only with an amount, a nutrient or compound only for its basis. */
export function supplementBody(f: SupplementFormValues): SupplementBody {
  return {
    brand: f.brand.trim() || null,
    name: f.name.trim(),
    category: f.category,
    form: f.form,
    servingQuantity: f.servingQuantity ?? 1,
    servingUnit: f.servingUnit.trim() || 'serving',
    servingWeightG: f.servingWeightG && f.servingWeightG > 0 ? f.servingWeightG : null,
    barcode: f.barcode.replace(/\D/g, '') || null,
    ingredients: f.ingredients
      .filter(i => i.name.trim())
      .map(i => ({
        name: i.name.trim(),
        amount: i.amount,
        unit: i.amount == null ? null : i.unit,
        amountBasis: i.amountBasis,
        nutrientCode: i.amountBasis === 'nutrient' && i.nutrientCode ? i.nutrientCode : null,
        compoundId: i.amountBasis === 'compound' && i.compoundId ? i.compoundId : null
      }))
  }
}

/** The days before `date` that the history shows: two weeks. */
export const HISTORY_DAYS = 14
