#!/usr/bin/env node
// The nutrition API for the one API (docs/WAVE3.md, step 2.4): every route handler the merged app
// keeps, bundled with its dependencies into dist/api.mjs, with a copy of the migrations beside it.
// The gym API loads it and serves the handlers under /api/nutrition/v1/*, with its own sign-in.
//
//   node apps/nutrition/scripts/build-api.mjs [--out <dir>]
//
// The handlers stay Next.js route files (src/app/api/v1/**/route.ts) until the Next.js app goes
// (step 3), so both run the same code meanwhile. Sign-in, accounts, admin, pairing with openGym and
// Web Push are not served: the one API has its own login, one owner, and no second app to pair.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const API = path.join(ROOT, 'src/app/api/v1')
const argOut = process.argv.indexOf('--out')
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : path.join(ROOT, 'dist')

// Left out, by the first part of the path under /api/v1, and single methods (deleting the account
// went with the gym's in Wave 2).
export const NOT_SERVED = [
  'auth', 'admin', 'integration', 'push', 'health', 'me/passkeys', 'me/password', 'me/sessions', 'me/tokens',
  // The getting-started card went with the tour (FEATURES.md).
  'me/progress',
  // Weigh-ins, measurements and the day note are the gym's records (docs/WAVE3.md, step 2.2): the
  // app writes them over /api/gym/sync, and nutrition reads them through useBodySource.
  'body-weights', 'measurements', 'diary/[date]/note',
]
const NOT_SERVED_METHODS = { me: ['DELETE'] }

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
  .filter((r) => !NOT_SERVED.some((n) => r === n || r.startsWith(n + '/')))
  .sort((a, b) => (specificity(a) < specificity(b) ? -1 : 1))

// The entry: a table of [segments, module], and a dispatcher over it. A segment `[name]` matches
// any one path part and reaches the handler as params.name, as Next.js gives it.
const entry = `
import { fileURLToPath } from 'node:url'
import { createDb, setDbForTests } from '@/db'
import { hostAuth } from '@/server/host'
export { useBodySource } from '@/modules/body/source'
export { useTrainingSource } from '@/modules/training/source'
${served.map((r, i) => `import * as r${i} from '@/app/api/v1/${r}/route'`).join('\n')}

const table = [
${served.map((r, i) => `  [${JSON.stringify(r.split('/'))}, r${i}, ${JSON.stringify(NOT_SERVED_METHODS[r] || [])}],`).join('\n')}
]

/** Opens the shared database and brings nutrition's tables up to date. */
export async function open(url) {
  process.env.NUTRITION_MIGRATIONS ||= fileURLToPath(new URL('./drizzle', import.meta.url))
  const handle = await createDb(url, { migrate: true })
  setDbForTests(handle)
  return handle
}

/** The handler for a path under /api/v1 ('/diary/2026-12-14'); fn null when the path is served
 * but not with this method, null when it is not served at all. */
export function match(method, rest) {
  const parts = rest.split('/').filter(Boolean)
  let found = null
  for (const [segs, mod, without] of table) {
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
    const fn = without.includes(method) ? undefined : mod[method] || (method === 'HEAD' ? mod.GET : undefined)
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
  alias: { '@': path.join(ROOT, 'src') },
  // PGlite is reached only with a pglite: URL, which the one API never has.
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*'],
  // CommonJS dependencies inside an ESM bundle still call require() for node's own modules.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
})
fs.cpSync(path.join(ROOT, 'drizzle'), path.join(OUT, 'drizzle'), { recursive: true })
console.log(`nutrition api: ${served.length} routes -> ${path.relative(process.cwd(), path.join(OUT, 'api.mjs'))}`)
