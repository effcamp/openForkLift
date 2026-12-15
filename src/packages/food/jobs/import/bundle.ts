// Makes the datasets that ship with the server (catalogue/foods/*.ndjson.gz) from the published
// downloads, unzipped. Run it again for a new edition; docs/FOOD_DATA.md has the links.
//
//   pnpm bundle:foods --foundation=<json[.gz]> --sr=<json> --fndds=<json> --cnf=<folder of CSVs>
//
// All four are needed, because foods are compared: a Canadian food that Health Canada copied from
// USDA unchanged, and an SR Legacy food that has a newer Foundation edition, are left out.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants, gzipSync } from 'node:zlib'
import { readCnf } from '../../modules/sources/cnf'
import { LICENSES } from '../../modules/sources/licenses'
import type { NormalizedFood } from '../../modules/sources/types'
import { normalizeFdcFood } from '../../modules/sources/usda'
import { packFood, type DatasetHeader } from './bundled'
import { args, streamJsonArray } from './lib'

const OUT = fileURLToPath(new URL('../../../../../catalogue/foods/', import.meta.url))
const { flags } = args()
for (const f of ['foundation', 'sr', 'fndds', 'cnf'])
  if (!flags[f]) {
    console.error('usage: pnpm bundle:foods --foundation=<json> --sr=<json> --fndds=<json> --cnf=<folder>')
    process.exit(1)
  }

type Usda = { food: NormalizedFood; ndb: number | null }
async function usda(file: string): Promise<Usda[]> {
  const out: Usda[] = []
  for await (const raw of streamJsonArray(file)) {
    const food = normalizeFdcFood(raw)
    if (food) out.push({ food, ndb: Number((raw as { ndbNumber?: unknown }).ndbNumber) || null })
  }
  return out
}
const complete = ({ nutrients: n, servings }: NormalizedFood) =>
  n.energy !== undefined && n.protein !== undefined && n.fat !== undefined && n.carbohydrate !== undefined && servings.length > 0

async function write(name: string, head: Omit<DatasetHeader, 'foods' | 'version'>, all: NormalizedFood[]) {
  // a food nobody can log (no energy, not even kJ) is left out
  const foods = all.filter((f) => f.nutrients.energy !== undefined)
  const version = /\d{4}(-\d{2}){0,2}$/.exec(name)?.[0] ?? ''
  const text = [JSON.stringify({ ...head, version, foods: foods.length } satisfies DatasetHeader), ...foods.map(packFood)].join('\n') + '\n'
  const gz = gzipSync(text, { level: constants.Z_BEST_COMPRESSION })
  await writeFile(path.join(OUT, `${name}.ndjson.gz`), gz)
  console.log(`${name}: ${foods.length} foods, ${Math.round(gz.length / 1024)} kB`)
}
const version = (file: string) => /\d{4}-\d{2}(-\d{2})?/.exec(path.basename(file))?.[0]
const usdaHead = (dataset: string, type: string) => ({
  dataset,
  source: 'usda' as const,
  license: LICENSES.usda.id,
  attribution: `${LICENSES.usda.attribution} ${type}`,
  url: 'https://fdc.nal.usda.gov/food-details/{id}/nutrients',
})

const foundation = await usda(flags.foundation)
const sr = await usda(flags.sr)
const fndds = await usda(flags.fndds)
const newer = new Set(foundation.filter((f) => f.ndb && complete(f.food)).map((f) => f.ndb))
const srNdb = new Set(sr.map((f) => f.ndb))
const csv = (name: string) => readFile(path.join(flags.cnf, `${name}.csv`), 'utf8')
const cnf = readCnf({
  foods: await csv('Food_Name'),
  groups: await csv('CNF_Food_Group'),
  nutrientNames: await csv('Nutrient_Name'),
  amounts: await csv('Nutrient_Amount'),
  measureNames: await csv('Measure_Name'),
  measures: await csv('Measure_Weight_Conversion'),
})

await write(`usda-foundation-${version(flags.foundation)}`, usdaHead('USDA Foundation Foods', 'Foundation'), foundation.map((f) => f.food))
await write(`usda-sr-legacy-${version(flags.sr)}`, usdaHead('USDA SR Legacy', 'SR Legacy'), sr.filter((f) => !f.ndb || !newer.has(f.ndb)).map((f) => f.food))
await write(`usda-fndds-${flags['fndds-version'] ?? version(flags.fndds)}`, usdaHead('USDA survey foods (FNDDS)', 'Survey (FNDDS)'), fndds.map((f) => f.food))
await write(
  `cnf-${flags['cnf-version'] ?? '2026'}`,
  { dataset: 'Canadian Nutrient File', source: 'cnf', license: LICENSES.cnf.id, attribution: LICENSES.cnf.attribution, url: LICENSES.cnf.source },
  cnf.filter((c) => !(c.copyOfNdb && srNdb.has(c.copyOfNdb))).map((c) => c.food),
)
