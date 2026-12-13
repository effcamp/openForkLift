// Builds openNutrition for the phone alone (see local/README.md) into .local-out/:
//   node scripts/local/build.mjs [worker] [seed] [app]      (no argument: all three)
//
//   worker  local/w/worker.js: the route handlers and PGlite, for a Web Worker
//   seed    local/seed.tar.gz: a migrated database with the public-domain catalogue in it
//   app     the screens, as a static export of the Next.js app (no /api, no sign-in pages)
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, rm, writeFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from './gen.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = path.join(ROOT, '.local-out')
const r = (...p) => path.join(ROOT, ...p)
const steps = process.argv.slice(2).length ? process.argv.slice(2) : ['worker', 'seed', 'app']

// Files of the server that are swapped for a phone version, and Node modules that become shims.
const REPLACE = new Map([
  [r('src/db/index.ts'), r('local/shims/db.ts')],
  [r('src/modules/ai/image.ts'), r('local/shims/image.ts')],
  [r('src/server/publicFetch.ts'), r('local/shims/publicFetch.ts')],
])
const MODULES = {
  'node:crypto': r('local/shims/crypto.ts'),
  crypto: r('local/shims/crypto.ts'),
  'node:fs/promises': r('local/shims/fs.ts'),
  'node:path': r('local/shims/path.ts'),
  'web-push': r('local/shims/web-push.ts'),
  sharp: r('local/shims/empty.ts'),
  postgres: r('local/shims/empty.ts'),
}

const phone = {
  name: 'phone',
  setup(b) {
    b.onResolve({ filter: /^(node:crypto|crypto|node:fs\/promises|node:path|web-push|sharp|postgres)$/ }, (a) => ({ path: MODULES[a.path] }))
    // anything else of Node that slips in is a mistake worth a build error, not a silent stub
    b.onLoad({ filter: /\.ts$/ }, async (a) => {
      const to = REPLACE.get(a.path)
      if (!to) return null
      return { contents: await readFile(to, 'utf8'), loader: 'ts', resolveDir: path.dirname(to) }
    })
  },
}

async function worker() {
  console.log('worker:', await generate())
  const dir = path.join(OUT, 'local/w')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const res = await build({
    entryPoints: [r('local/worker.ts')],
    outfile: path.join(dir, 'worker.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    // the Android web view and the iPhone's (iOS 15.5 and up, the app's minimum)
    target: ['chrome109', 'safari15'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    tsconfig: r('tsconfig.json'),
    plugins: [phone],
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_RUNTIME': '"local"' },
    metafile: true,
    logLevel: 'warning',
  })
  // PGlite fetches these next to itself (new URL('./pglite.wasm', import.meta.url)); the
  // extension one level up ('../pg_trgm.tar.gz')
  const pg = r('node_modules/@electric-sql/pglite/dist')
  for (const f of ['pglite.wasm', 'pglite.data', 'initdb.wasm']) await cp(path.join(pg, f), path.join(dir, f))
  // not *.gz: Android's packaging unpacks those and drops the ending (local/shims/db.ts)
  await cp(path.join(pg, 'pg_trgm.tar.gz'), path.join(OUT, 'local/pg_trgm.bundle'))
  const size = (await stat(path.join(dir, 'worker.js'))).size
  const node = Object.keys(res.metafile.inputs).filter((i) => /^node:/.test(i))
  console.log(`worker: ${(size / 1e6).toFixed(1)} MB`, node.length ? `UNRESOLVED NODE: ${node}` : '')
}

async function seed() {
  // a real PGlite, migrated and filled by the same scripts a server uses, then packed
  const dir = path.join(OUT, '.seed-db')
  await rm(dir, { recursive: true, force: true })
  await mkdir(path.join(OUT, 'local'), { recursive: true })
  const env = { ...process.env, DATABASE_URL: `pglite:${dir}`, SEED_OUT: path.join(OUT, 'local/seed.bundle') }
  execFileSync('npx', ['tsx', 'scripts/local/seed.ts'], { cwd: ROOT, env, stdio: 'inherit' })
  await rm(dir, { recursive: true, force: true })
}

async function app() {
  // The export is built from a copy of the source without the parts that need a server.
  const src = path.join(OUT, '.app-src')
  await rm(src, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  for (const f of ['src', 'public', 'local', 'package.json', 'tsconfig.json', 'postcss.config.mjs', 'next-env.d.ts']) await cp(r(f), path.join(src, f), { recursive: true })
  // of local/ the screens only need the page's side (client.ts); the rest is the worker's
  for (const e of await readdir(path.join(src, 'local'))) if (!['client.ts', 'protocol.ts'].includes(e)) await rm(path.join(src, 'local', e), { recursive: true, force: true })
  for (const gone of ['src/app/api', 'src/app/(auth)', 'src/proxy.ts', 'src/instrumentation.ts', 'src/app/manifest.ts', 'src/app/(public)/offline', 'src/app/(public)/share', 'public/sw.js']) await rm(path.join(src, gone), { recursive: true, force: true })
  await cp(r('local/app/not-found.tsx'), path.join(src, 'src/app/not-found.tsx'))
  await cp(r('local/app/next.config.ts'), path.join(src, 'next.config.ts'))
  // A page with a placeholder in its address needs to say which addresses exist. The pages are
  // client components, so each gets a small server page in front that lists them.
  const wrap = async (dir, body) => {
    const page = path.join(src, 'src/app', dir, 'page.tsx')
    await cp(page, path.join(src, 'src/app', dir, 'PageClient.tsx'))
    await writeFile(page, `import PageClient from './PageClient'\n${body}\nexport default function Page() {\n  return <PageClient />\n}\n`)
  }
  const sections = await readFile(r('src/app/(app)/settings/sections.tsx'), 'utf8')
  const block = /export const PAGES = \{([\s\S]*?)\n\} as const/.exec(sections)?.[1] ?? ''
  const pages = [...block.matchAll(/^  (\w+): \{/gm)].map((m) => m[1])
  if (pages.length < 5) throw new Error('could not read the settings pages from sections.tsx')
  await wrap('(app)/settings/[page]', `export const dynamicParams = false\nexport function generateStaticParams() {\n  return ${JSON.stringify(pages.map((page) => ({ page })))}\n}`)
  await wrap('(app)/nutrients/[code]', `import { NUTRIENT_CODES } from '@/lib/nutrients/registry'\nexport const dynamicParams = false\nexport function generateStaticParams() {\n  return NUTRIENT_CODES.map((code) => ({ code }))\n}`)
  // one exported page stands for every recipe ("_"); the app serves it for any id (OnWebViewClient)
  await wrap('(app)/recipes/[id]', `export const dynamicParams = false\nexport function generateStaticParams() {\n  return [{ id: 'new' }, { id: '_' }]\n}`)
  execFileSync('ln', ['-s', r('node_modules'), path.join(src, 'node_modules')])
  execFileSync('nice', ['-n', '19', 'npx', 'next', 'build'], { cwd: src, env: { ...process.env, NEXT_PUBLIC_ON_LOCAL: '1', NEXT_PUBLIC_APP_VERSION: JSON.parse(await readFile(r('mobile/package.json'), 'utf8')).version, NEXT_TELEMETRY_DISABLED: '1' }, stdio: 'inherit' })
  const exported = path.join(src, 'out')
  for (const e of await readdir(OUT)) if (e !== 'local' && !e.startsWith('.')) await rm(path.join(OUT, e), { recursive: true, force: true })
  for (const e of await readdir(exported)) await cp(path.join(exported, e), path.join(OUT, e), { recursive: true })
  // index.html and offline.html are the server picker's names in the app (mobile/shell)
  await cp(path.join(OUT, 'index.html'), path.join(OUT, 'app-index.html'))
  await rm(path.join(OUT, 'offline.html'), { force: true })
  await rm(path.join(OUT, 'index.html'), { force: true })
  await rm(src, { recursive: true, force: true })
}

await mkdir(OUT, { recursive: true })
if (steps.includes('worker')) await worker()
if (steps.includes('seed')) await seed()
if (steps.includes('app')) await app()
if (existsSync(path.join(OUT, 'app-index.html'))) await writeFile(path.join(OUT, 'local/built.json'), JSON.stringify({ at: new Date().toISOString() }))
console.log('done:', OUT)
