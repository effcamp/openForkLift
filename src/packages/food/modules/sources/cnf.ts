// The Canadian Nutrient File (Health Canada): generic foods as sold in Canada, with Canadian
// fortification. Open Government Licence - Canada. Its terms ask that the nutrient values are not
// changed, so they are never rounded here; a value only moves to our unit for that nutrient.
// The download is a set of CSV tables joined by Food_Code; `readCnf` joins them.

import { energyLooksInconsistent, type Serving } from '@/lib/nutrients/calc'
import { NUTRIENT_BY_CODE, type NutrientCode, type NutrientMap } from '@/lib/nutrients/registry'
import { convertNutrientMass } from '@/lib/nutrients/units'
import { splitLine } from './csv'
import { LICENSES } from './licenses'
import type { NormalizedFood } from './types'
import { startOfDay } from '@forklift/core/time'

/** CNF Nutrient_Code (the old USDA numbers) -> our code. */
const CNF_MAP: Record<string, NutrientCode> = {
  208: 'energy', 203: 'protein', 204: 'fat', 205: 'carbohydrate', 291: 'fibre', 269: 'sugars',
  606: 'saturated_fat', 645: 'monounsaturated_fat', 646: 'polyunsaturated_fat', 605: 'trans_fat',
  851: 'omega3_ala', 629: 'omega3_epa', 621: 'omega3_dha', 601: 'cholesterol',
  307: 'sodium', 306: 'potassium', 301: 'calcium', 304: 'magnesium', 305: 'phosphorus', 303: 'iron',
  309: 'zinc', 312: 'copper', 315: 'manganese', 317: 'selenium',
  320: 'vitamin_a', 404: 'vitamin_b1', 405: 'vitamin_b2', 406: 'vitamin_b3', 410: 'vitamin_b5',
  415: 'vitamin_b6', 416: 'vitamin_b7', 435: 'vitamin_b9', 418: 'vitamin_b12', 401: 'vitamin_c',
  328: 'vitamin_d', 323: 'vitamin_e', 430: 'vitamin_k', 255: 'water', 221: 'alcohol', 262: 'caffeine',
}
const UNITS: Record<string, 'g' | 'mg' | 'µg' | 'kcal'> = { gram: 'g', milligram: 'mg', microgram: 'µg', kilocalorie: 'kcal' }

/** The same groups under USDA's names, so one category holds both. */
const GROUPS: Record<string, string> = {
  Babyfoods: 'Baby Foods',
  'Soups, Sauces and Gravies': 'Soups, Sauces, and Gravies',
  'Sausages and Luncheon meats': 'Sausages and Luncheon Meats',
  'Breakfast cereals': 'Breakfast Cereals',
  'Fruits and fruit juices': 'Fruits and Fruit Juices',
  'Nuts and Seeds': 'Nut and Seed Products',
  'Lamb, Veal and Game': 'Lamb, Veal, and Game Products',
  'Cereals, Grains and Pasta': 'Cereal Grains and Pasta',
  'Mixed Dishes': 'Meals, Entrees, and Side Dishes',
}

export interface CnfTables {
  foods: string
  groups: string
  nutrientNames: string
  amounts: string
  measureNames: string
  measures: string
}

type Row = Record<string, string>
function table(text: string): Row[] {
  const [head, ...rows] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => splitLine(l, ','))
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}
const number = (s: string): number | null => (s !== '' && Number.isFinite(Number(s)) && Number(s) >= 0 ? Number(s) : null)

export interface CnfFood {
  food: NormalizedFood
  /** the USDA SR food it was taken from, when Health Canada changed nothing in it */
  copyOfNdb: number | null
}

const millilitres = (label: string): number | null => Number(/^(\d+)\s*ml$/i.exec(label)?.[1] ?? 0) || null
// what people pick first: a piece ("1 slice"), then a cup, then the rest as listed
const rank = (label: string) => (/^1 (?!food guide)/i.test(label) ? 0 : /^250 ml/i.test(label) ? 1 : /food guide/i.test(label) ? 3 : 2)

// Each food's nutrients, in the units ForkLift keeps them in.
function cnfNutrients(t: CnfTables, units: Map<string, (typeof UNITS)[string] | undefined>) {
  const nutrients = new Map<string, NutrientMap>()
  for (const r of table(t.amounts)) {
    const code = CNF_MAP[r.Nutrient_Code]
    const unit = units.get(r.Nutrient_Code)
    const amount = number(r.Nutrient_Amount)
    if (!code || !unit || amount === null) continue
    const target = NUTRIENT_BY_CODE[code].unit
    const value = unit === 'kcal' || target === 'kcal' ? (unit === target ? amount : null) : unit === target ? amount : convertNutrientMass(amount, unit, target)
    if (value === null) continue
    const map = nutrients.get(r.Food_Code) ?? {}
    map[code] = value
    nutrients.set(r.Food_Code, map)
  }
  return nutrients
}

// Each food's household measures. Type 6 is a measure; the others are waste and cooking yield.
// A measure in grams adds nothing.
function cnfServings(t: CnfTables, labels: Map<string, string>) {
  const servings = new Map<string, (Serving & { label: string })[]>()
  for (const r of table(t.measures)) {
    const label = labels.get(r.Measure_Code)
    const grams = number(r.Measure_Weight_Conversion)
    if (r.Measure_Type_Code !== '6' || !label || !grams || /^\d+(\.\d+)?\s*g$/i.test(label)) continue
    const list = servings.get(r.Food_Code) ?? []
    list.push({ id: `m${r.Measure_Code}`, label: label.slice(0, 80), quantity: grams, unit: 'g' })
    servings.set(r.Food_Code, list)
  }
  return servings
}

// g per ml from the first serving measured by volume, when it is plausible
function cnfDensity(own: Serving[]): number | null {
  const density = own.map((s) => s.quantity / (millilitres(s.label) ?? 0)).find(Number.isFinite) ?? null
  return density && density > 0.2 && density < 2.5 ? Math.round(density * 1000) / 1000 : null
}

export function readCnf(t: CnfTables): CnfFood[] {
  const groups = new Map(table(t.groups).map((r) => [r.CNF_Food_Group_Code, r.CNF_Food_Group_Description_EN]))
  const units = new Map(table(t.nutrientNames).map((r) => [r.Nutrient_Code, UNITS[r.Nutrient_Unit?.toLowerCase()]]))
  const labels = new Map(table(t.measureNames).map((r) => [r.Measure_Code, r.Measure_Description_and_Unit_EN]))

  const nutrients = cnfNutrients(t, units)
  const servings = cnfServings(t, labels)
  const out: CnfFood[] = []
  for (const r of table(t.foods)) {
    const name = r.Food_Description_EN
    if (!r.Food_Code || !name) continue
    const n = nutrients.get(r.Food_Code) ?? {}
    const own = (servings.get(r.Food_Code) ?? []).toSorted((a, b) => rank(a.label) - rank(b.label))
    const quality: string[] = []
    if (Object.keys(n).length === 0) quality.push('no_nutrition_data')
    if (energyLooksInconsistent(n)) quality.push('energy_inconsistent')
    const group = groups.get(r.CNF_Food_Group_Code) ?? null
    out.push({
      food: {
        source: 'cnf',
        sourceId: r.Food_Code,
        name: name.slice(0, 200),
        brand: null,
        category: group && (GROUPS[group] ?? group),
        barcode: null,
        barcodeAliases: [],
        basisUnit: 'g',
        nutrients: n,
        nutrientFlags: {},
        density: cnfDensity(own),
        servings: own,
        defaultServingId: own[0]?.id ?? null,
        packageQuantity: null,
        packageUnit: null,
        ingredientsText: null,
        imageUrl: null,
        imageLicense: null,
        license: LICENSES.cnf.id,
        attribution: LICENSES.cnf.attribution,
        sourceUrl: LICENSES.cnf.source,
        language: 'en',
        qualityFlags: quality,
        synonyms: r.Alternate_Description_EN ? [r.Alternate_Description_EN.slice(0, 200)] : [],
        sourceUpdatedAt: r.Food_Last_Updated_Date ? new Date(startOfDay(r.Food_Last_Updated_Date, 'UTC')) : null,
      },
      copyOfNdb: r.Food_Source_Code === '0' ? number(r.USDA_NDB_Code) || null : null,
    })
  }
  return out
}
