// The datasets that ship with the server (catalogue/foods/*.ndjson.gz): one file per dataset, made by
// `pnpm bundle:foods` (bundle.ts) from the published downloads. The first line says what the dataset
// is; every other line is one food, with only the fields that aren't empty or the same for all.
import type { FoodSource } from '../../db/schema'
import type { NormalizedFood } from '../../modules/sources/types'
import { readLines } from './lib'
import { dayOf, startOfDay } from '@forklift/core/time'

export interface DatasetHeader {
  /** what the log and the docs call it */
  dataset: string
  version: string
  source: FoodSource
  license: string
  attribution: string
  /** the page of one food, with {id} for its source id */
  url: string
  foods: number
}

const EMPTY = {
  brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g', nutrientFlags: {}, density: null, servings: [],
  packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, language: 'en', qualityFlags: [],
} satisfies Partial<NormalizedFood>

const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'object' && !(v instanceof Date) && Object.keys(v).length === 0)

export function packFood(f: NormalizedFood): string {
  const { source: _s, license: _l, attribution: _a, sourceUrl: _u, defaultServingId: _d, sourceUpdatedAt, servings, ...rest } = f
  const out = Object.fromEntries(Object.entries(rest).filter(([k, v]) => !blank(v) && v !== EMPTY[k as keyof typeof EMPTY]))
  return JSON.stringify({
    ...out,
    // the default serving is always the first
    ...(servings.length ? { servings: servings.map((s) => (s.unit === 'g' ? [s.id, s.label, s.quantity] : [s.id, s.label, s.quantity, s.unit])) } : {}),
    ...(sourceUpdatedAt ? { updated: dayOf(sourceUpdatedAt.getTime(), 'UTC') } : {}),
  })
}

type Packed = Pick<NormalizedFood, 'sourceId' | 'name' | 'nutrients'> & Partial<NormalizedFood> & { updated?: string }
export function unpackFood(line: string, h: DatasetHeader): NormalizedFood {
  const { updated, servings: packed, ...rest } = JSON.parse(line) as Omit<Packed, 'servings'> & { servings?: [string, string, number, ('g' | 'ml')?][] }
  const servings = (packed ?? []).map(([id, label, quantity, unit = 'g']) => ({ id, label, quantity, unit }))
  return {
    ...EMPTY,
    ...rest,
    source: h.source,
    license: h.license,
    attribution: h.attribution,
    sourceUrl: h.url.replace('{id}', rest.sourceId),
    servings,
    defaultServingId: servings[0]?.id ?? null,
    sourceUpdatedAt: updated ? new Date(startOfDay(updated, 'UTC')) : null,
  }
}

/** The header, then every food of a bundled file. */
export async function openDataset(file: string): Promise<{ header: DatasetHeader; foods: AsyncGenerator<NormalizedFood> }> {
  const lines = readLines(file)
  const first = await lines.next()
  if (first.done) throw new Error(`${file} is empty`)
  const header = JSON.parse(first.value) as DatasetHeader
  async function* foods() {
    for await (const line of lines) yield unpackFood(line, header)
  }
  return { header, foods: foods() }
}
