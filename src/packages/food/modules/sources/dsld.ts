// NIH Dietary Supplement Label Database (DSLD): US supplement labels with declared ingredient
// amounts. US government work, public domain. API: https://api.ods.od.nih.gov/dsld/v9/
//
// US Supplement Facts declare vitamins and minerals as the nutrient itself (21 CFR 101.36:
// "Magnesium 400 mg" with the form in parentheses), so mineral/vitamin rows are stored with
// amountBasis 'nutrient' and their amount as a declared elemental amount.

import { allBarcodeKeys, normalizeBarcode } from '@forklift/contract/food/barcode'
import type { SupplementCategory } from '@/db/schema'
import { config } from '@/server/config'
import { guessCategory, guessNutrientCode, normalizeIngredient, type NormalizedIngredient } from '../supplements/normalize'
import { fetchJson, ProviderThrottle } from './http'
import { LICENSES } from './licenses'
import { ProviderError } from './types'

export interface NormalizedSupplement {
  source: 'dsld' | 'user' | 'off'
  sourceId: string
  brand: string | null
  name: string
  category: SupplementCategory
  form: 'powder' | 'capsule' | 'tablet' | 'softgel' | 'liquid' | 'gummy' | 'other'
  servingQuantity: number
  servingUnit: string
  servingWeightG: number | null
  servingsPerContainer: number | null
  barcode: string | null
  barcodeAliases: string[]
  license: string
  attribution: string
  sourceUrl: string | null
  ingredients: NormalizedIngredient[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const NUTRIENT_CATEGORIES = new Set(['vitamin', 'mineral', 'fat', 'sugar', 'protein', 'carbohydrate', 'fatty acid'])

function servingUnit(u: string): string {
  const s = u.toLowerCase().replace(/\(s\)$/, '').trim()
  if (s.startsWith('gram')) return 'g'
  if (/capsule|vegcap/.test(s)) return 'capsule'
  if (/tablet|caplet/.test(s)) return 'tablet'
  if (/softgel/.test(s)) return 'softgel'
  if (/scoop/.test(s)) return 'scoop'
  if (/gumm|chew/.test(s)) return 'gummy'
  if (/teaspoon/.test(s)) return 'tsp'
  if (s.startsWith('milliliter') || s === 'ml') return 'ml'
  return s || 'serving'
}

function form(state: string | undefined): NormalizedSupplement['form'] {
  const s = (state ?? '').toLowerCase()
  if (s.includes('powder')) return 'powder'
  if (s.includes('softgel')) return 'softgel'
  if (s.includes('capsule')) return 'capsule'
  if (s.includes('tablet') || s.includes('caplet')) return 'tablet'
  if (s.includes('liquid')) return 'liquid'
  if (s.includes('gummy') || s.includes('chew')) return 'gummy'
  return 'other'
}

function flattenRows(rows: any[], out: any[] = []): any[] {
  for (const r of rows ?? []) {
    if (!r) continue
    out.push(r)
    if (Array.isArray(r.nestedRows) && r.nestedRows.length) flattenRows(r.nestedRows, out)
  }
  return out
}

// One row of a label's ingredients, the amount of its first serving size.
function dsldIngredient(r: any): NormalizedIngredient {
  const q = (r.quantity ?? []).find((x: any) => (x.servingSizeOrder ?? 1) === 1) ?? (r.quantity ?? [])[0]
  const rawUnit = q?.unit ? String(q.unit) : null
  const amount = q && typeof q.quantity === 'number' && rawUnit !== 'NP' && q.quantity >= 0 ? q.quantity : null
  const category = String(r.category ?? '').toLowerCase()
  const code = guessNutrientCode(r.name, r.ingredientGroup)
  const isNutrient = !!code && (NUTRIENT_CATEGORIES.has(category) || code === 'energy')
  return normalizeIngredient({
    name: String(r.name),
    amount,
    unit: rawUnit && rawUnit !== 'NP' ? rawUnit.replace(/[{}]/g, '').replace(/^Gram\(s\)$/, 'g').replace(/^Calories?(\(s\))?$/, 'kcal') : null,
    form: (r.forms ?? []).map((f: any) => f.name).join(', ') || null,
    amountBasis: isNutrient ? 'nutrient' : 'ingredient',
    nutrientCode: isNutrient ? code : null,
    notes: r.notes ? String(r.notes).slice(0, 500) : null,
  })
}

function labelServing(label: any): { unit: string; qty: number } {
  const serving = (label.servingSizes ?? [])[0]
  const unit = serving ? servingUnit(String(serving.unit ?? '')) : 'serving'
  const qty = serving && serving.minQuantity > 0 ? Number(serving.minQuantity) : 1
  return { unit, qty }
}

const perContainer = (label: any): number | null => (Number(label.servingsPerContainer) > 0 ? Number(label.servingsPerContainer) : null)

export function normalizeDsldLabel(label: any): NormalizedSupplement | null {
  if (!label || label.id === undefined || !label.fullName) return null
  const { unit, qty } = labelServing(label)
  const ingredients: NormalizedIngredient[] = []
  const groups: string[] = []
  for (const r of flattenRows(label.ingredientRows)) {
    if (r.ingredientGroup === 'Header') continue
    groups.push(String(r.ingredientGroup ?? ''))
    ingredients.push(dsldIngredient(r))
  }
  const bc = label.upcSku ? normalizeBarcode(String(label.upcSku)) : null
  return {
    source: 'dsld',
    sourceId: String(label.id),
    brand: label.brandName ? String(label.brandName).slice(0, 120) : null,
    name: String(label.fullName).slice(0, 200),
    category: guessCategory(String(label.fullName), label.productType?.langualCodeDescription ?? null, groups),
    form: form(label.physicalState?.langualCodeDescription),
    servingQuantity: qty,
    servingUnit: unit,
    servingWeightG: unit === 'g' ? qty : null,
    servingsPerContainer: perContainer(label),
    barcode: bc?.canonical ?? null,
    barcodeAliases: bc ? allBarcodeKeys(bc) : [],
    license: LICENSES.dsld.id,
    attribution: LICENSES.dsld.attribution,
    sourceUrl: `https://dsld.od.nih.gov/label/${label.id}`,
    ingredients,
  }
}

const throttle = new ProviderThrottle('NIH DSLD', 30, 60_000)

export async function dsldSearch(query: string, size = 10, signal?: AbortSignal): Promise<{ id: string; brand: string; name: string; offMarket: boolean }[]> {
  const c = config()
  if (!c.DSLD_ENABLED) throw new ProviderError('NIH DSLD', 'not_configured', 'DSLD is disabled')
  await throttle.take()
  const u = new URL(`${c.DSLD_BASE_URL}/search-filter`)
  u.searchParams.set('q', query)
  u.searchParams.set('size', String(Math.min(size, 25)))
  const r = await fetchJson('NIH DSLD', u.toString(), { signal, timeoutMs: c.OFF_TIMEOUT_MS * 2 })
  const data = r.data as any
  if (!data || !Array.isArray(data.hits)) throw new ProviderError('NIH DSLD', 'invalid_response', 'Unexpected search response')
  return data.hits.map((h: any) => ({ id: String(h._id), brand: h._source?.brandName ?? '', name: h._source?.fullName ?? '', offMarket: h._source?.offMarket === 1 }))
}

export async function dsldLabel(id: string, signal?: AbortSignal): Promise<NormalizedSupplement | null> {
  const c = config()
  if (!/^\d+$/.test(id)) return null
  await throttle.take()
  const r = await fetchJson('NIH DSLD', `${c.DSLD_BASE_URL}/label/${id}`, { signal, timeoutMs: c.OFF_TIMEOUT_MS * 2 })
  return r.status === 404 ? null : normalizeDsldLabel(r.data)
}
