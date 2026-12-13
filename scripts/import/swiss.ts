// Import the Swiss Food Composition Database workbook.
//
//   npm run import:swiss -- ./imports/Schweizer_Nahrwertdatenbank.xlsx
//
// Download the Excel file from https://naehrwertdaten.ch/en/downloads/. Free use, including
// commercial, with acknowledgement of the source (kept in every record's attribution).
// Both sheets are imported: generic foods ("Generische Lebensmittel") and branded products
// ("Markenprodukte").
import path from 'node:path'
import readXlsxFile from 'read-excel-file/node'
import { mapSwissHeader, normalizeSwissRow } from '../../src/modules/sources/swiss'
import { args, FoodBatcher, finishRun, openDb, startRun } from './lib'

const { positional } = args()
const file = positional[0]
if (!file) {
  console.error('usage: npm run import:swiss -- <Schweizer_Nahrwertdatenbank.xlsx>')
  process.exit(1)
}
const sheets = await readXlsxFile(file)
const { db, close } = await openDb()
let version: string | null = null
const runId = await startRun(db, 'swiss', path.basename(file), null)
const batch = new FoodBatcher(db, runId)
try {
  for (const { sheet, data } of sheets) {
    const kind = /Generisch/i.test(sheet) ? 'generic' : /Marken/i.test(sheet) ? 'brand' : null
    if (!kind) continue
    const title = String(data[0]?.[0] ?? '')
    version = /V\s*[\d.]+\s*\([^)]*\)/.exec(title)?.[0] ?? version
    const headerRow = data.findIndex((r) => r.some((c) => c === 'ID') && r.some((c) => c === 'Name'))
    if (headerRow < 0) throw new Error(`Sheet "${sheet}": header row not found`)
    const map = mapSwissHeader(data[headerRow].map((c) => (c === null ? null : String(c))))
    for (const row of data.slice(headerRow + 1)) {
      await batch.add(normalizeSwissRow(row as (string | number | null)[], map, kind, version ? `Version ${version}` : null))
    }
  }
  await batch.flush()
  await finishRun(db, runId, batch.stats)
  console.log(`\nSwiss Food Composition Database import done: ${JSON.stringify(batch.stats)}`)
} catch (e) {
  await finishRun(db, runId, batch.stats, (e as Error).message)
  throw e
} finally {
  await close()
}
