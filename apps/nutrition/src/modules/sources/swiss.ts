// Swiss Food Composition Database (naehrwertdaten.ch, FSVO). Free use including commercial,
// with acknowledgement of the source. Distributed as an Excel workbook with German headers;
// the import script reads it and passes header + rows here.
//
// Cell conventions in the workbook: "k.A." = no data (unknown), "Sp." = traces,
// "<0.5" = below the given limit. Each value column is followed by a derivation column
// ("Schätzung" = estimate) and a source column.

import type { NutrientCode, NutrientFlags, NutrientMap } from '@/lib/nutrients/registry'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import { LICENSES } from './licenses'
import type { NormalizedFood } from './types'

/** Header prefix -> [code, factor to canonical unit]. Headers carry their unit in parentheses. */
const SWISS_COLUMNS: [RegExp, NutrientCode, number][] = [
  [/^Energie, Kilokalorien/, 'energy', 1],
  [/^Fett, total/, 'fat', 1],
  [/^Fettsäuren, gesättigt/, 'saturated_fat', 1],
  [/^Fettsäuren, einfach ungesättigt/, 'monounsaturated_fat', 1],
  [/^Fettsäuren, mehrfach ungesättigt/, 'polyunsaturated_fat', 1],
  [/^Alpha-Linolensäure/, 'omega3_ala', 1],
  [/^Eicosapentaensäure/, 'omega3_epa', 1000],
  [/^Docosahexaensäure/, 'omega3_dha', 1000],
  [/^Cholesterin/, 'cholesterol', 1],
  [/^Kohlenhydrate, verfügbar/, 'carbohydrate', 1],
  [/^Zucker/, 'sugars', 1],
  [/^Stärke/, 'starch', 1],
  [/^Nahrungsfasern/, 'fibre', 1],
  [/^Protein/, 'protein', 1],
  [/^Alkohol/, 'alcohol', 1],
  [/^Wasser/, 'water', 1],
  [/^Vitamin A-Aktivität, RAE/, 'vitamin_a', 1],
  [/^Vitamin B1/, 'vitamin_b1', 1],
  [/^Vitamin B2/, 'vitamin_b2', 1],
  [/^Vitamin B6/, 'vitamin_b6', 1],
  [/^Vitamin B12/, 'vitamin_b12', 1],
  [/^Niacin \(mg\)/, 'vitamin_b3', 1],
  [/^Folat/, 'vitamin_b9', 1],
  [/^Pantothensäure/, 'vitamin_b5', 1],
  [/^Vitamin C/, 'vitamin_c', 1],
  [/^Vitamin D/, 'vitamin_d', 1],
  [/^Vitamin E/, 'vitamin_e', 1],
  [/^Kalium/, 'potassium', 1],
  [/^Natrium/, 'sodium', 1],
  [/^Calcium/, 'calcium', 1],
  [/^Magnesium/, 'magnesium', 1],
  [/^Phosphor/, 'phosphorus', 1],
  [/^Eisen/, 'iron', 1],
  [/^Jod/, 'iodine', 1],
  [/^Zink/, 'zinc', 1],
  [/^Selen/, 'selenium', 1],
]

export interface SwissColumnMap {
  id: number
  name: number
  synonyms: number
  category: number
  density: number
  basis: number
  kj: number
  nutrients: { index: number; code: NutrientCode; factor: number }[]
}

export function mapSwissHeader(header: (string | null)[]): SwissColumnMap {
  const find = (re: RegExp) => header.findIndex((h) => typeof h === 'string' && re.test(h.trim()))
  const nutrients: SwissColumnMap['nutrients'] = []
  for (const [re, code, factor] of SWISS_COLUMNS) {
    const index = find(re)
    if (index >= 0 && !nutrients.some((n) => n.code === code)) nutrients.push({ index, code, factor })
  }
  const m = { id: find(/^ID$/), name: find(/^Name$/), synonyms: find(/^Synonyme$/), category: find(/^Kategorie$/), density: find(/^Dichte$/), basis: find(/^Bezugseinheit$/), kj: find(/^Energie, Kilojoule/), nutrients }
  if (m.id < 0 || m.name < 0 || nutrients.length < 5) throw new Error('This does not look like the Swiss Food Composition Database workbook (header row not recognised)')
  return m
}

type Cell = string | number | null | undefined

function parseCell(v: Cell): { value: number; flag?: 'trace' } | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? { value: v } : null
  const s = v.trim()
  if (s === '' || s === 'k.A.' || s === '-') return null
  if (s === 'Sp.' || s.startsWith('<')) return { value: 0, flag: 'trace' }
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? { value: n } : null
}

export function normalizeSwissRow(row: Cell[], m: SwissColumnMap, sheet: 'generic' | 'brand', version: string | null): NormalizedFood | null {
  const id = row[m.id]
  const name = row[m.name]
  if (id === null || id === undefined || !name) return null
  const nutrients: NutrientMap = {}
  const flags: NutrientFlags = {}
  for (const n of m.nutrients) {
    const c = parseCell(row[n.index])
    if (!c) continue
    nutrients[n.code] = c.value * n.factor
    const derivation = row[n.index + 1]
    if (c.flag) flags[n.code] = c.flag
    else if (typeof derivation === 'string' && /Schätzung/i.test(derivation)) flags[n.code] = 'estimated'
  }
  if (nutrients.energy === undefined && m.kj >= 0) {
    const kj = parseCell(row[m.kj])
    if (kj && !kj.flag) {
      nutrients.energy = kj.value / 4.184
      flags.energy = 'derived'
    }
  }
  const basis = m.basis >= 0 ? String(row[m.basis] ?? '') : ''
  const perMl = /100\s*ml/i.test(basis)
  const density = m.density >= 0 ? parseCell(row[m.density])?.value || null : null
  const synonyms = m.synonyms >= 0 && row[m.synonyms] ? String(row[m.synonyms]).split(/[;,]/).map((s) => s.trim()).filter(Boolean) : []
  const quality: string[] = []
  if (energyLooksInconsistent(nutrients)) quality.push('energy_inconsistent')
  return {
    source: 'swiss',
    sourceId: `${sheet === 'generic' ? 'g' : 'b'}${id}`,
    name: String(name).trim().slice(0, 200),
    brand: null,
    category: m.category >= 0 && row[m.category] ? String(row[m.category]).trim() : null,
    barcode: null,
    barcodeAliases: [],
    basisUnit: perMl ? 'ml' : 'g',
    nutrients,
    nutrientFlags: flags,
    density,
    servings: [],
    defaultServingId: null,
    packageQuantity: null,
    packageUnit: null,
    ingredientsText: null,
    imageUrl: null,
    imageLicense: null,
    license: LICENSES.swiss.id,
    attribution: version ? `${LICENSES.swiss.attribution}, ${version}` : LICENSES.swiss.attribution,
    sourceUrl: 'https://naehrwertdaten.ch/en/',
    language: 'de',
    qualityFlags: quality,
    synonyms,
    sourceUpdatedAt: null,
  }
}

/**
 * The French, Italian and English editions of the workbook use the same IDs: read one sheet's
 * names (and synonyms) so they can be added to the records imported from the German edition.
 * The language comes from the header ("Name" en, "Nom" fr, "Nome" it, "Name"+"Synonyme" de).
 */
export function swissNames(header: (string | null)[], rows: (string | number | null)[][]): { lang: 'en' | 'fr' | 'it' | 'de'; items: { id: string; name: string; synonyms: string[] }[] } | null {
  const h = header.map((c) => (typeof c === 'string' ? c.trim() : ''))
  const id = h.indexOf('ID')
  const nameIdx = h.findIndex((c) => /^(Name|Nom|Nome)$/.test(c))
  if (id < 0 || nameIdx < 0) return null
  const syn = h.findIndex((c) => /^(Synonyms|Synonymes|Sinonimi|Synonyme)$/.test(c))
  const lang = h[nameIdx] === 'Nom' ? 'fr' : h[nameIdx] === 'Nome' ? 'it' : h[syn] === 'Synonyme' ? 'de' : 'en'
  const items = rows.flatMap((r) => {
    const rid = r[id]
    const name = r[nameIdx]
    if (rid === null || rid === undefined || !name) return []
    const synonyms = syn >= 0 && r[syn] ? String(r[syn]).split(/[;,]/).map((x) => x.trim()).filter(Boolean) : []
    return [{ id: String(rid), name: String(name).trim().slice(0, 200), synonyms }]
  })
  return { lang, items }
}
