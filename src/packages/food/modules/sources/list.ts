// Which data sources this server uses, with their licences: the app's Food sources screen.
import { sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { foods } from '@/db/schema'
import { config } from '@/server/config'
import { LICENSES } from './licenses'

/** Food tables a server admin imported from CSV (pnpm import:csv), each with its own licence. */
async function csvTables() {
  // the public about page never fails over this list: no database, no tables
  try {
    const db = await getDb()
    const rows = await db
      .selectDistinct({ attribution: foods.attribution, license: foods.license, url: foods.sourceUrl })
      .from(foods)
      .where(sql`${foods.source} = 'csv'`)
      .limit(20)
    return rows.map((r) => ({
      id: 'csv',
      name: r.attribution.split(': ')[0],
      live: false,
      license: { id: r.license, name: r.license, url: r.url ?? '', attribution: r.attribution, redistributable: true },
    }))
  } catch {
    return []
  }
}

export async function dataSources() {
  const c = config()
  return {
    sources: [
      { id: 'off', name: 'Open Food Facts', live: c.OFF_ENABLED, license: LICENSES.off },
      { id: 'usda', name: 'USDA FoodData Central', live: c.USDA_ENABLED && !!c.USDA_API_KEY, license: LICENSES.usda },
      { id: 'cnf', name: 'Canadian Nutrient File', live: false, license: LICENSES.cnf },
      ...(await csvTables()),
      { id: 'dsld', name: 'NIH Dietary Supplement Label Database', live: c.DSLD_ENABLED, license: LICENSES.dsld },
      { id: 'user', name: 'Community contributions', live: false, license: LICENSES.user },
    ],
    operator: {
      name: c.PRIVACY_OPERATOR?.trim() || null,
      contact: c.PRIVACY_CONTACT?.trim() || null,
      backupRetention: c.PRIVACY_BACKUP_RETENTION?.trim() || null,
    },
  }
}
