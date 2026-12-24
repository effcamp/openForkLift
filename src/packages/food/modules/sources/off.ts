// Open Food Facts: packaged foods, brands, barcodes, label nutrients.
// Data: ODbL 1.0 (attribution + share-alike for the database). Images: CC BY-SA 3.0.
// API etiquette (https://openfoodfacts.github.io/openfoodfacts-server/api/): send a descriptive
// User-Agent, at most 15 product reads and 10 searches a minute from one IP address, which is this
// server's for everyone on it. ProviderThrottle enforces that. Read there on 2026-12-23.

import { allBarcodeKeys, normalizeBarcode } from '@forklift/contract/food/barcode'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import type { NutrientCode, NutrientFlags, NutrientMap } from '@/lib/nutrients/registry'
import { config } from '@/server/config'
import { fetchJson, ProviderThrottle } from './http'
import { LICENSES } from './licenses'
import { fitServing, saysVolume } from './serving'
import type { FoodSourceAdapter, NormalizedFood } from './types'
import { ProviderError } from './types'
import type { FoodScores } from '@/db/schema'
import { SODIUM_TO_SALT } from '@/lib/nutrients/units'

/** OFF nutriment key -> [our code, factor from OFF's stored unit]. OFF stores _100g values in grams (energy in kcal/kJ). */
const OFF_MAP: Record<string, [NutrientCode, number]> = {
  proteins: ['protein', 1],
  carbohydrates: ['carbohydrate', 1],
  sugars: ['sugars', 1],
  starch: ['starch', 1],
  fat: ['fat', 1],
  'saturated-fat': ['saturated_fat', 1],
  'monounsaturated-fat': ['monounsaturated_fat', 1],
  'polyunsaturated-fat': ['polyunsaturated_fat', 1],
  'trans-fat': ['trans_fat', 1],
  'alpha-linolenic-acid': ['omega3_ala', 1],
  'eicosapentaenoic-acid': ['omega3_epa', 1e3],
  'docosahexaenoic-acid': ['omega3_dha', 1e3],
  cholesterol: ['cholesterol', 1e3],
  fiber: ['fibre', 1],
  sodium: ['sodium', 1e3],
  potassium: ['potassium', 1e3],
  calcium: ['calcium', 1e3],
  magnesium: ['magnesium', 1e3],
  phosphorus: ['phosphorus', 1e3],
  iron: ['iron', 1e3],
  zinc: ['zinc', 1e3],
  copper: ['copper', 1e3],
  manganese: ['manganese', 1e3],
  selenium: ['selenium', 1e6],
  iodine: ['iodine', 1e6],
  'vitamin-a': ['vitamin_a', 1e6],
  'vitamin-b1': ['vitamin_b1', 1e3],
  'vitamin-b2': ['vitamin_b2', 1e3],
  'vitamin-pp': ['vitamin_b3', 1e3],
  'pantothenic-acid': ['vitamin_b5', 1e3],
  'vitamin-b6': ['vitamin_b6', 1e3],
  biotin: ['vitamin_b7', 1e6],
  'vitamin-b9': ['vitamin_b9', 1e6],
  'vitamin-b12': ['vitamin_b12', 1e6],
  'vitamin-c': ['vitamin_c', 1e3],
  'vitamin-d': ['vitamin_d', 1e6],
  'vitamin-e': ['vitamin_e', 1e3],
  'vitamin-k': ['vitamin_k', 1e6],
  caffeine: ['caffeine', 1e3],
}

/** Nutri-Score (a to e) and NOVA processing group (1 to 4) as Open Food Facts computed them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function offScores(p: any): FoodScores {
  const out: FoodScores = {}
  const g = typeof p.nutriscore_grade === 'string' ? p.nutriscore_grade.toLowerCase() : ''
  if (/^[a-e]$/.test(g)) out.nutriscore = g
  const n = Number(p.nova_group)
  if (Number.isInteger(n) && n >= 1 && n <= 4) out.nova = n
  return out
}

export const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'product_name_de',
  'product_name_fr',
  'product_name_it',
  'product_name_es',
  'product_name_pt',
  'product_name_vi',
  'product_name_zh',
  'generic_name',
  'brands',
  'categories_tags',
  'quantity',
  'product_quantity',
  'product_quantity_unit',
  'serving_size',
  'serving_quantity',
  'serving_quantity_unit',
  'nutriments',
  'nutrition_data_per',
  'image_front_url',
  'ingredients_text',
  'last_modified_t',
  'lang',
  'nutriscore_grade',
  'nova_group',
].join(',')

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (v: any): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
}

function readNutrients(nm: Record<string, any>, suffix: '_100g' | '_serving'): { nutrients: NutrientMap; flags: NutrientFlags } {
  const nutrients: NutrientMap = {}
  const flags: NutrientFlags = {}
  for (const [key, [code, f]] of Object.entries(OFF_MAP)) {
    const v = num(nm[key + suffix])
    if (v !== null) nutrients[code] = v * f
  }
  const kcal = num(nm['energy-kcal' + suffix])
  const kj = num(nm['energy-kj' + suffix]) ?? num(nm['energy' + suffix])
  if (kcal !== null) nutrients.energy = kcal
  else if (kj !== null) {
    nutrients.energy = kj / 4.184
    flags.energy = 'derived'
  }
  if (nutrients.sodium === undefined) {
    const salt = num(nm['salt' + suffix])
    if (salt !== null) {
      nutrients.sodium = (salt / SODIUM_TO_SALT) * 1000
      flags.sodium = 'derived'
    }
  }
  return { nutrients, flags }
}

/**
 * The bulk export since 2026 keeps the label values in `nutrition.input_sets` and leaves
 * `nutriments` empty (#34; the live API still fills `nutriments`). This rebuilds the old shape from
 * the label set: source "packaging", as sold, per 100 g, else per 100 ml, else per serving. OFF's
 * own estimates (source "estimate", and `aggregated_set`, which mixes them in) are not label values
 * and stay out.
 */
// One label value in OFF's old `nutriments` shape: energy by its unit, the rest in grams.
function labelValue(out: Record<string, number>, name: string, raw: any, suffix: string) {
  const v = num(raw?.value)
  if (v === null) return
  const unit = String(raw?.unit ?? 'g').toLowerCase()
  if (name === 'energy-kcal' || unit === 'kcal') out['energy-kcal' + suffix] = v
  else if (name === 'energy-kj' || name === 'energy' || unit === 'kj') out['energy-kj' + suffix] = v
  else out[name + suffix] = unit === 'mg' ? v / 1000 : unit === 'µg' || unit === 'mcg' || unit === 'ug' ? v / 1e6 : v
}

/** The label's own values, as they were typed: per 100 g, else per 100 ml, else per serving. */
function labelSet(p: any): any {
  const sets: any[] = Array.isArray(p?.nutrition?.input_sets) ? p.nutrition.input_sets : []
  const label = sets.filter((x) => x && x.source === 'packaging' && (x.preparation ?? 'as_sold') === 'as_sold' && x.nutrients && typeof x.nutrients === 'object')
  return label.find((x) => x.per === '100g') ?? label.find((x) => x.per === '100ml') ?? label.find((x) => x.per === 'serving')
}

export function nutrimentsFromInputSets(p: any): Record<string, number> | null {
  const set = labelSet(p)
  if (!set) return null
  const suffix = set.per === 'serving' ? '_serving' : '_100g'
  const out: Record<string, number> = {}
  for (const [name, raw] of Object.entries(set.nutrients as Record<string, any>)) labelValue(out, name, raw, suffix)
  return Object.keys(out).length ? out : null
}

function isLiquid(p: any): boolean {
  const u = String(p.product_quantity_unit ?? '').toLowerCase()
  if (u === 'ml' || u === 'l' || u === 'cl') return true
  if (u === 'g' || u === 'kg') return false
  // without a pack size (the CSV export has many), the serving says it
  const { quantity, serving_size: serving } = p as { quantity?: string; serving_size?: string }
  return saysVolume(quantity || serving || '')
}

function offName(p: any): string {
  return String(p.product_name || p.product_name_en || p.product_name_de || p.product_name_fr || p.generic_name || '').trim()
}

// the label's name in each app language, when Open Food Facts has it
function offNames(p: any): Record<string, string> {
  return Object.fromEntries(
    // Open Food Facts has no zh-Hans or zh-Hant field; product_name_zh is the one Chinese label name it
    // has, in whichever script the label is printed, so both Chinese languages get it
    ([['en', 'en'], ['de', 'de'], ['fr', 'fr'], ['it', 'it'], ['es', 'es'], ['pt', 'pt'], ['vi', 'vi'], ['zh-Hans', 'zh'], ['zh-Hant', 'zh']] as [string, string][])
      .map(([l, off]): [string, string] => [l, String(p[`product_name_${off}`] ?? '').trim().slice(0, 200)])
      .filter(([, v]) => v),
  )
}

function offImage(p: any) {
  return {
    imageUrl: typeof p.image_front_url === 'string' && p.image_front_url.startsWith('https://') ? p.image_front_url : null,
    imageLicense: p.image_front_url ? LICENSES.off.imageLicense : null,
  }
}

// The nutrients per 100 g (or ml), else per serving: converted to 100 when the serving's size is
// known, else kept per serving. And what looks wrong about them.
function offValues(nm: Record<string, unknown>, servingQty: number | null) {
  let { nutrients, flags } = readNutrients(nm, '_100g')
  let per: '100' | 'serving' | 'only serving' = '100'
  const quality: string[] = []
  if (Object.keys(nutrients).length === 0) {
    const perServing = readNutrients(nm, '_serving')
    if (Object.keys(perServing.nutrients).length > 0) {
      quality.push('per_serving_only')
      flags = perServing.flags
      per = servingQty ? 'serving' : 'only serving'
      const f = servingQty ? 100 / servingQty : 1
      nutrients = Object.fromEntries(Object.entries(perServing.nutrients).map(([k, v]) => [k, (v as number) * f]))
    } else quality.push('no_nutrition_data')
  }
  if (energyLooksInconsistent(nutrients)) quality.push('energy_inconsistent')
  // kJ typed as kcal, or a pack's values typed as per 100 g: nothing has more than 900 kcal or 100 g protein in 100 g
  if (per !== 'only serving' && implausible(nutrients)) quality.push('implausible')
  return { nutrients, flags, per, quality }
}

const implausible = (n: Record<string, number | undefined>) =>
  (n.energy ?? 0) > 900 || (n.protein ?? 0) > 100 || (n.fat ?? 0) > 100 || (n.carbohydrate ?? 0) > 100

interface LabelFields {
  serving_size?: string | number
  serving_quantity?: string | number
  serving_quantity_unit?: string
  nutrition_data_per?: string | number
  set?: { per?: string | number } | undefined
}

/** What the values are per, where Open Food Facts says so for certain. Its "100g" is no such thing (serving.ts). */
function offPer(p: LabelFields, fromSets: boolean, per: '100' | 'serving' | 'only serving'): 'ml' | 'serving' | null {
  const set = fromSets ? (labelSet(p) as LabelFields['set']) : null
  const said = String((set ? set.per : p.nutrition_data_per) ?? '').toLowerCase()
  if (said === '100ml') return 'ml'
  return said === 'serving' || per === 'serving' ? 'serving' : null
}

const offUnit = (u: unknown): 'g' | 'ml' | null => (u === 'g' || u === 'ml' ? u : null)

/** The product's serving and what its values are for; without a size, values per serving stay that. */
function offServing(p: LabelFields, pack: 'g' | 'ml', { nutrients, flags }: Pick<NormalizedFood, 'nutrients'> & { flags: NormalizedFood['nutrientFlags'] }, per: ReturnType<typeof offPer>, only: boolean) {
  const label = String(p.serving_size ?? '')
  if (only) return { basisUnit: 'serving' as const, servings: [{ id: 'serving', label: (label || '1 serving').slice(0, 80), quantity: 1, unit: 'serving' as const }], defaultServingId: 'serving', density: null }
  return fitServing({ label, quantity: num(p.serving_quantity), unit: offUnit(p.serving_quantity_unit), pack, nutrients, flags, per })
}

const offBrand = (p: any): string | null => (String(p.brands ?? '').split(',')[0]?.trim() || null)?.slice(0, 120) ?? null

const offIngredients = (p: any): string | null => (p.ingredients_text ? String(p.ingredients_text).slice(0, 4000) : null)

const positive = (n: number | null): number | null => (n && n > 0 ? n : null)

const offCategory = (p: any): string | null =>
  Array.isArray(p.categories_tags) && p.categories_tags.length ? String(p.categories_tags.at(-1)).replace(/^[a-z]{2}:/, '').replace(/-/g, ' ') : null

const offUpdated = (p: any): Date | null => (num(p.last_modified_t) ? new Date(num(p.last_modified_t)! * 1000) : null)

export function normalizeOffProduct(p: any): NormalizedFood | null {
  const code = String(p?.code ?? '')
  const bc = normalizeBarcode(code)
  const name = offName(p)
  if (!name || !code) return null

  const legacy = p.nutriments && Object.keys(p.nutriments).length ? p.nutriments : null
  const nm = legacy ?? nutrimentsFromInputSets(p) ?? {}
  const pack: 'g' | 'ml' = isLiquid(p) ? 'ml' : 'g'
  const { nutrients, flags, per, quality } = offValues(nm, num(p.serving_quantity))
  const { basisUnit, servings, defaultServingId, density } = offServing(p as LabelFields, pack, { nutrients, flags }, offPer(p as LabelFields, !legacy, per), per === 'only serving')
  const pq = positive(num(p.product_quantity))
  return {
    source: 'off',
    sourceId: code,
    name: name.slice(0, 200),
    // the label's name in each app language, when Open Food Facts has it
    names: offNames(p),
    brand: offBrand(p),
    category: offCategory(p),
    barcode: bc?.canonical ?? null,
    barcodeAliases: bc ? allBarcodeKeys(bc) : [],
    basisUnit,
    nutrients,
    nutrientFlags: flags,
    density,
    servings,
    defaultServingId,
    packageQuantity: pq,
    packageUnit: pq ? pack : null,
    ingredientsText: offIngredients(p),
    ...offImage(p),
    license: LICENSES.off.id,
    attribution: LICENSES.off.attribution,
    sourceUrl: `https://world.openfoodfacts.org/product/${encodeURIComponent(code)}`,
    language: typeof p.lang === 'string' ? p.lang : null,
    qualityFlags: quality,
    scores: offScores(p),
    popularity: num((p as Record<string, unknown>).unique_scans_n) ?? 0,
    sourceUpdatedAt: offUpdated(p),
  }
}

/**
 * A row of the CSV export (en.openfoodfacts.org.products.csv, tab separated) as the product the
 * other readers take. It has the main name only, and the nutrients per 100 g in OFF's units.
 */
export function offCsvProduct(row: Record<string, string>): Record<string, unknown> {
  const nutriments = Object.fromEntries(Object.entries(row).filter(([k, v]) => k.endsWith('_100g') && v !== ''))
  return { ...row, nutriments, categories_tags: row.categories_tags ? row.categories_tags.split(',') : [], countries_tags: row.countries_tags ? row.countries_tags.split(',') : [], image_front_url: row.image_url || undefined }
}

/** Enough of a label to log: energy and the three macros, with values that can be true. */
export function hasUsableLabel(f: NormalizedFood): boolean {
  const n = f.nutrients
  return f.barcode !== null && n.energy !== undefined && n.protein !== undefined && n.fat !== undefined && n.carbohydrate !== undefined && !f.qualityFlags.includes('implausible')
}

const readThrottle = new ProviderThrottle('Open Food Facts', 15, 60_000)
const searchThrottle = new ProviderThrottle('Open Food Facts', 10, 60_000)

export function offAdapter(): FoodSourceAdapter {
  const c = config()
  const headers = { 'User-Agent': c.OFF_USER_AGENT, Accept: 'application/json' }
  return {
    id: 'off',
    name: 'Open Food Facts',
    license: LICENSES.off,
    async lookupBarcode(gtin, signal) {
      await readThrottle.take()
      const url = `${c.OFF_BASE_URL}/api/v2/product/${encodeURIComponent(gtin)}.json?fields=${OFF_FIELDS}`
      const r = await fetchJson('Open Food Facts', url, { headers, signal, timeoutMs: c.OFF_TIMEOUT_MS })
      const data = r.data as any
      if (r.status === 404 || !data || data.status === 0 || !data.product) return null
      return normalizeOffProduct({ ...data.product, code: data.product.code ?? data.code ?? gtin })
    },
    async search(query, opts = {}) {
      await searchThrottle.take()
      const u = new URL(`${c.OFF_BASE_URL}/cgi/search.pl`)
      u.searchParams.set('search_terms', query)
      u.searchParams.set('search_simple', '1')
      u.searchParams.set('action', 'process')
      u.searchParams.set('json', '1')
      u.searchParams.set('page', String(opts.page ?? 1))
      u.searchParams.set('page_size', String(Math.min(opts.pageSize ?? 20, 50)))
      u.searchParams.set('fields', OFF_FIELDS)
      if (opts.countryTag) {
        u.searchParams.set('tagtype_0', 'countries')
        u.searchParams.set('tag_contains_0', 'contains')
        u.searchParams.set('tag_0', opts.countryTag)
      }
      const r = await fetchJson('Open Food Facts', u.toString(), { headers, signal: opts.signal, timeoutMs: c.OFF_TIMEOUT_MS * 2 })
      const data = r.data as any
      if (!data || !Array.isArray(data.products)) throw new ProviderError('Open Food Facts', 'invalid_response', 'Unexpected search response')
      return data.products.map(normalizeOffProduct).filter((x: NormalizedFood | null): x is NormalizedFood => x !== null)
    },
  }
}
