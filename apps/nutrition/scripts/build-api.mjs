#!/usr/bin/env node
// Nutrition for the one API (docs/WAVE3.md, step 2.4): its operations (src/ops.ts) and the food
// export (src/export.ts), bundled with their dependencies into dist/api.mjs, with a copy of the
// migrations beside it. The gym API loads it (apps/gym/api/nutrition.ts) and runs the operations
// for its signed-in owner.
//
//   node apps/nutrition/scripts/build-api.mjs [--out <dir>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
// What the operations take and answer, shared with the gym API's tRPC router. It sits outside this
// package, so its zod is this package's (nodePaths): the image's build installs no other.
const alias = { '@': path.join(ROOT, 'src'), '@contract': path.join(ROOT, '../gym/api/trpc/food') }
const nodePaths = [path.join(ROOT, 'node_modules')]
const argOut = process.argv.indexOf('--out')
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : path.join(ROOT, 'dist')

const entry = `
import { fileURLToPath } from 'node:url'
import { createDb, setDbForTests } from '@/db'
import { count } from 'drizzle-orm'
import { foods } from '@/db/schema'
import { seedCatalogue } from './scripts/import/seed-catalogue'
export { useBodySource } from '@/modules/body/source'
export { useTrainingSource } from '@/modules/training/source'
export { callFood, refusal } from '@/ops'
export { exportFood } from '@/export'

/** Opens the shared database and brings nutrition's tables up to date. */
export async function open(url) {
  process.env.NUTRITION_MIGRATIONS ||= fileURLToPath(new URL('./drizzle', import.meta.url))
  const handle = await createDb(url, { migrate: true })
  setDbForTests(handle)
  opened = handle
  return handle
}
let opened = null

/** Seeds the bundled catalogue (./seed) when it has no foods yet, so a new server can search
 * food from its first start. True when it seeded. */
export async function seedIfEmpty(log = console.log) {
  const [{ n }] = await opened.db.select({ n: count() }).from(foods)
  if (Number(n) > 0) return false
  await seedCatalogue(opened.db, fileURLToPath(new URL('./seed', import.meta.url)), log)
  return true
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
  nodePaths,
  // PGlite is reached only with a pglite: URL, which the one API never has.
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*'],
  // CommonJS dependencies inside an ESM bundle still call require() for node's own modules.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
})
fs.cpSync(path.join(ROOT, 'drizzle'), path.join(OUT, 'drizzle'), { recursive: true })
fs.cpSync(path.join(ROOT, 'seed'), path.join(OUT, 'seed'), { recursive: true })

// The one-off jobs (scripts/seed.ts and scripts/import/*), bundled the same way into tools/, so the
// API image runs them too: `node /opt/forklift-nutrition/tools/import-usda.mjs <file>`.
const tools = { seed: 'scripts/seed.ts', migrate: 'scripts/migrate.ts' }
for (const f of ['usda', 'off', 'dsld', 'csv']) tools[`import-${f}`] = `scripts/import/${f}.ts`
await build({
  entryPoints: Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, path.join(ROOT, v)])),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outdir: path.join(OUT, 'tools'),
  outExtension: { '.js': '.mjs' },
  alias,
  nodePaths,
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
})
console.log(`nutrition api -> ${path.relative(process.cwd(), path.join(OUT, 'api.mjs'))}`)
