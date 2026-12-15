#!/usr/bin/env node
// The nutrition API for the one API (docs/WAVE3.md, step 2.4): every route handler under
// src/app/api/v1, bundled with its dependencies into dist/api.mjs, with a copy of the migrations
// beside it. The gym API loads it and serves the handlers under /api/nutrition/v1/*, with its own
// sign-in.
//
//   node apps/nutrition/scripts/build-api.mjs [--out <dir>]
//
// The handlers keep the shape of Next.js route files (src/app/api/v1/**/route.ts, a function per
// method taking a Request and { params }), though the Next.js app itself is gone (docs/WAVE3.md,
// area 9): this dispatcher is the only thing that serves them now.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const API = path.join(ROOT, 'src/app/api/v1')
// What the operations take and answer, shared with the gym API's tRPC router. It sits outside this
// package, so its zod is this package's (nodePaths): the image's build installs no other.
const alias = { '@': path.join(ROOT, 'src'), '@contract': path.join(ROOT, '../gym/api/trpc/food') }
const nodePaths = [path.join(ROOT, 'node_modules')]
const argOut = process.argv.indexOf('--out')
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : path.join(ROOT, 'dist')

function routeFiles(dir, rel = '') {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...routeFiles(path.join(dir, e.name), r))
    else if (e.name === 'route.ts') out.push(rel)
  }
  return out
}

// A path part that names itself wins over a [param] in the same place (diary/entries before
// diary/[date]), as in Next.js: the table is tried in this order.
const specificity = (r) => r.split('/').map((s) => (s.startsWith('[') ? '\uffff' : s)).join('/')
const served = routeFiles(API)
  .sort((a, b) => (specificity(a) < specificity(b) ? -1 : 1))

// The entry: a table of [segments, module], and a dispatcher over it. A segment `[name]` matches
// any one path part and reaches the handler as params.name, as Next.js gives it.
const entry = `
import { fileURLToPath } from 'node:url'
import { createDb, setDbForTests } from '@/db'
import { hostAuth } from '@/server/host'
import { count } from 'drizzle-orm'
import { foods } from '@/db/schema'
import { seedCatalogue } from './scripts/import/seed-catalogue'
export { useBodySource } from '@/modules/body/source'
export { useTrainingSource } from '@/modules/training/source'
export { callFood, refusal } from '@/ops'
${served.map((r, i) => `import * as r${i} from '@/app/api/v1/${r}/route'`).join('\n')}

const table = [
${served.map((r, i) => `  [${JSON.stringify(r.split('/'))}, r${i}],`).join('\n')}
]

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

/** The handler for a path under /api/v1 ('/diary/2026-12-14'); fn null when the path is served
 * but not with this method, null when it is not served at all. */
export function match(method, rest) {
  const parts = rest.split('/').filter(Boolean)
  let found = null
  for (const [segs, mod] of table) {
    if (segs.length !== parts.length) continue
    const params = {}
    let ok = true
    for (let i = 0; i < segs.length && ok; i++) {
      const s = segs[i]
      if (s.startsWith('[') && s.endsWith(']')) {
        try { params[s.slice(1, -1)] = decodeURIComponent(parts[i]) } catch { ok = false }
      } else ok = s === parts[i]
    }
    if (!ok) continue
    const fn = mod[method] || (method === 'HEAD' ? mod.GET : undefined)
    if (typeof fn === 'function') return { fn, params }
    found = { fn: null, params }
  }
  return found
}

/** Answers a Request for the caller the host has (or has not) signed in. */
export function handle(fn, request, params, signedIn) {
  return hostAuth.run({ signedIn }, () => fn(request, { params: Promise.resolve(params) }))
}

export const routes = table.map(([segs]) => '/' + segs.join('/'))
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
console.log(`nutrition api: ${served.length} routes -> ${path.relative(process.cwd(), path.join(OUT, 'api.mjs'))}`)
