// Add the French, Italian and English names of the Swiss Food Composition Database to the records
// already imported from the German edition. Idempotent; nutrients are never touched.
//
//   npm run import:swiss-names -- imports/swiss-lang/fr.xlsx imports/swiss-lang/it.xlsx imports/swiss-lang/en.xlsx
//
// Files: https://naehrwertdaten.ch (each language's download page). Same licence as the German edition.
import readXlsxFile from 'read-excel-file/node'
import { and, eq, sql } from 'drizzle-orm'
import { foods } from '../../src/db/schema'
import { searchKey } from '../../src/modules/foods/text'
import { swissNames } from '../../src/modules/sources/swiss'
import { args, openDb } from './lib'

const { positional } = args()
if (!positional.length) {
  console.error('usage: npm run import:swiss-names -- <fr.xlsx> [it.xlsx] [en.xlsx]')
  process.exit(1)
}
const { db, close } = await openDb()
let updated = 0
try {
  for (const file of positional) {
    for (const { sheet, data } of await readXlsxFile(file)) {
      // ids are stored as g<ID> (generic foods) and b<ID> (branded products), like the German import does
      const prefix = /generic|génériques|generici|generisch/i.test(sheet) ? 'g' : /brand|marque|marca|marken/i.test(sheet) ? 'b' : null
      if (!prefix) continue
      const hi = data.findIndex((r) => r.some((c) => c === 'ID'))
      if (hi < 0) continue
      const parsed = swissNames(data[hi].map((c) => (c === null ? null : String(c))), data.slice(hi + 1) as (string | number | null)[][])
      if (!parsed) continue
      for (const it of parsed.items) {
        const [row] = await db.select({ id: foods.id, name: foods.name, brand: foods.brand, names: foods.names, searchText: foods.searchText }).from(foods).where(and(eq(foods.source, 'swiss'), eq(foods.sourceId, prefix + it.id))).limit(1)
        if (!row) continue
        const names = { ...row.names, [parsed.lang]: it.name }
        // every language's name and synonyms are searchable, so "poulet" finds "Pouletbrust"
        const extra = searchKey(it.name, ...it.synonyms)
        const searchText = row.searchText.includes(extra) ? row.searchText : `${row.searchText} ${extra}`.slice(0, 2000)
        await db.update(foods).set({ names, searchText, updatedAt: sql`now()` }).where(eq(foods.id, row.id))
        updated++
      }
      console.log(`${file}: ${parsed.lang}, ${parsed.items.length} names`)
    }
  }
  console.log(`done, ${updated} records updated`)
} finally {
  await close()
}
