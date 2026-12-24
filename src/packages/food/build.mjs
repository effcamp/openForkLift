#!/usr/bin/env node
// Nutrition for the one API (docs/ARCHITECTURE.md): its operations (ops.ts) and the food
// export (export.ts), bundled with their dependencies into dist/api.mjs, with a copy of the
// migrations beside it. The gym API loads it (src/services/api/nutrition.ts) and runs the operations
// for its signed-in owner.
//
//   node src/packages/food/build.mjs [--out <dir>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const alias = { '@': ROOT }
const argOut = process.argv.indexOf('--out')
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : path.join(ROOT, 'dist')

const entry = `
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createDb, useDb } from '@/db'
import { useConfig } from '@/server/config'
import { loadMissing } from './jobs/import/seed-catalogue'
import { fixServings } from './jobs/import/fix-servings'
export { useBodySource } from '@/modules/body/source'
export { useTrainingSource } from '@/modules/training/source'
export { callFood, pictureHashes, refusal } from '@/ops'
export { exportFood } from '@/export'

/** Opens the shared database and brings nutrition's tables up to date. The settings: src/packages/env/food.ts. */
export async function open(url, settings) {
  useConfig(settings)
  const migrations = fileURLToPath(new URL('./migrations', import.meta.url))
  const handle = await createDb(url, { migrate: true, migrations, max: settings.DATABASE_POOL_MAX })
  useDb(handle)
  opened = handle
  return handle
}
let opened = null

/** Loads the bundled food data (./seed) this database doesn't have yet: all of it on a new server, or one
 * restored from a backup that left the catalogue out, and on an upgrade the datasets the new version added. */
export const loadCatalogue = (log = console.log) => loadMissing(opened.db, fileURLToPath(new URL('./seed', import.meta.url)), log)

/** Puts right, once, what an earlier version stored wrong: how many products it changed, or null when that was done. */
export const fixCatalogue = () => fixServings(opened.db)

/** With OFF_COUNTRY set: that country's Open Food Facts products, when the last import is over 30 days
 * old. In a process of its own, because reading the export takes a minute or more of one core. */
export function refreshProducts(url, settings, log = console.log) {
  const tool = fileURLToPath(new URL('./tools/import-off.mjs', import.meta.url))
  const env = { ...process.env, DATABASE_URL: url, NUTRITION_MIGRATIONS: fileURLToPath(new URL('./migrations', import.meta.url)) }
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [tool, '--country=' + settings.OFF_COUNTRY, '--if-older=30'], { env }, (e, out, err) => {
      if (e) return reject(new Error(err.trim().split('\\n').at(-1) || e.message))
      if (out.trim()) log(out.trim())
      resolve()
    }).unref()
  })
}
`

fs.rmSync(OUT, { recursive: true, force: true })
await build({
  stdin: { contents: entry, resolveDir: ROOT, sourcefile: 'one-api-entry.mjs', loader: 'js' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(OUT, 'api.mjs'),
  alias,
  // PGlite is reached only with a pglite: URL, which the one API never has.
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*'],
  // CommonJS dependencies inside an ESM bundle still call require() for node's own modules.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
})
fs.cpSync(path.join(ROOT, 'migrations'), path.join(OUT, 'migrations'), { recursive: true })
fs.cpSync(path.join(ROOT, '../../../catalogue/foods'), path.join(OUT, 'seed'), { recursive: true })

// The one-off jobs (jobs/seed.ts and jobs/import/*), bundled the same way into tools/, so the
// API image runs them too: `node /opt/forklift-nutrition/tools/import-usda.mjs <file>`.
const tools = { seed: 'jobs/seed.ts', migrate: 'jobs/migrate.ts' }
for (const f of ['usda', 'off', 'dsld', 'csv']) tools[`import-${f}`] = `jobs/import/${f}.ts`
await build({
  entryPoints: Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, path.join(ROOT, v)])),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outdir: path.join(OUT, 'tools'),
  outExtension: { '.js': '.mjs' },
  alias,
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
})
console.log(`nutrition api -> ${path.relative(process.cwd(), path.join(OUT, 'api.mjs'))}`)
