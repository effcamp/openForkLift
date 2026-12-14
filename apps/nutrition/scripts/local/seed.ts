// The catalogue for the on-phone app, as a ready-made database: migrate a PGlite, fill it with the
// public-domain data (the bundled seed, and USDA SR Legacy and FNDDS when their downloads are in
// imports/), and pack its data directory. The phone unpacks it on the first start.
//
// Only data that may be passed on goes in: USDA FoodData Central and NIH DSLD are US government
// works. The Swiss database is not bundled (docs/data-sources.md), Open Food Facts is asked online.
//   DATABASE_URL=pglite:<dir> SEED_OUT=<file.tar.gz> tsx scripts/local/seed.ts
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'

const url = process.env.DATABASE_URL ?? ''
const out = process.env.SEED_OUT
if (!url.startsWith('pglite:') || url === 'pglite:memory' || !out) {
  console.error('DATABASE_URL=pglite:<dir> and SEED_OUT=<file> are needed')
  process.exit(1)
}
const dir = url.slice('pglite:'.length)
const run = (script: string, ...args: string[]) => execFileSync('npx', ['tsx', script, ...args], { stdio: 'inherit', env: process.env })

// each script opens the database, migrates if needed, and closes it again: one at a time
// SEED_KEEP=1 packs a database that is already filled (after a failed run)
const filled = process.env.SEED_KEEP === '1'
if (!filled) run('scripts/seed.ts')
const imports = path.join(process.cwd(), 'imports')
if (!filled && existsSync(imports)) {
  const files = await readdir(imports)
  for (const f of files.filter((f) => /^FoodData_Central_sr_legacy.*\.json(\.gz)?$/.test(f) || /^surveyDownload\.json(\.gz)?$/.test(f) || /^FoodData_Central_survey.*\.json(\.gz)?$/.test(f))) {
    console.log(`\n${f}`)
    run('scripts/import/usda.ts', path.join(imports, f))
  }
}

const { PGlite } = await import('@electric-sql/pglite')
const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
const pg = new PGlite({ dataDir: dir, extensions: { pg_trgm } })
await pg.waitReady
// nobody's account, session or setting may travel in the seed
const users = await pg.query<{ n: number }>('select count(*)::int as n from nutrition.users')
if (users.rows[0].n !== 0) throw new Error('the seed database has users in it')
const foods = await pg.query<{ n: number }>('select count(*)::int as n from nutrition.foods')
const supps = await pg.query<{ n: number }>('select count(*)::int as n from nutrition.supplements')
// one statement per call: VACUUM refuses to share a transaction
for (const sql of ['VACUUM FULL', 'ANALYZE', 'CHECKPOINT']) await pg.query(sql)
const wal = (await pg.query<{ f: string }>('select pg_walfile_name(pg_current_wal_lsn()) as f')).rows[0].f
await pg.close()

// Postgres keeps finished log segments around under the names of future ones (16 MB each, five of
// them after an import). A cleanly closed database only needs the one it is writing to: the rest
// would be two thirds of what the phone has to unpack on its first start.
const walDir = path.join(dir, 'pg_wal')
let dropped = 0
for (const f of await readdir(walDir)) {
  if (/^[0-9A-F]{24}$/.test(f) && f !== wal) {
    await rm(path.join(walDir, f))
    dropped++
  }
}

// Proof that it still starts, on a copy: opening it makes Postgres set a second log segment aside
// again, which is exactly the weight that was just taken out.
const probe = dir + '.probe'
await rm(probe, { recursive: true, force: true })
await cp(dir, probe, { recursive: true })
const again = new PGlite({ dataDir: probe, extensions: { pg_trgm } })
await again.waitReady
const check = await again.query<{ n: number }>('select count(*)::int as n from nutrition.foods')
await again.close()
await rm(probe, { recursive: true, force: true })
if (check.rows[0].n !== foods.rows[0].n) throw new Error('the trimmed database lost foods')

// packed the way PGlite's own dumpDataDir does it: a gzipped tar with every path from "/"
execFileSync('bash', ['-c', 'tar -P --owner=0 --group=0 --transform "s,^,/," -czf "$1" *', 'pack', out], { cwd: dir, stdio: 'inherit' })
const tar = { size: (await stat(out)).size }
console.log(`dropped ${dropped} spare log segments`)
console.log(`\nseed: ${foods.rows[0].n} foods, ${supps.rows[0].n} supplements, ${(tar.size / 1e6).toFixed(1)} MB -> ${out}`)
