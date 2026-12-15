import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { lazyAssets, stampSw } from './scripts/sw-stamp.mjs'
import { mobileViewport } from './src/lib/viewport-zoom.ts'

const backend = process.env.API_TARGET || 'http://127.0.0.1:3000'
// The API refuses a state-changing request that a browser sent from anywhere other than its own
// ORIGIN (the CSRF guard in api/server.js). The dev server is on a different port, so the page's
// real Origin is not ORIGIN — modern browsers get through on Sec-Fetch-Site: same-origin, and
// presenting the expected Origin here covers the ones that don't send it. Match your .env if you
// changed ORIGIN: API_ORIGIN=https://gym.example.com npm run dev
const apiOrigin = process.env.API_ORIGIN || 'http://localhost:8080'
// Exercise media: the repository has none (upstream's are licensed for openGym only), so by default
// every exercise shows a plain tile. In dev, APP_MEDIA_DIR serves a private copy that holds still/
// and clip/ (see catalogueMedia below), or MEDIA_TARGET proxies them from a server of your choice.
const media = process.env.MEDIA_TARGET
const appMediaDir = process.env.APP_MEDIA_DIR
const catalogueMedia = {
  name: 'opengym-catalogue-media',
  configureServer(server) {
    if (media || !appMediaDir) return
    const dirs = { '/exercise-media/still/': ['still', '.webp'], '/exercise-media/clip/': ['clip', '.mp4'] }
    const root = resolve(appMediaDir)
    server.middlewares.use((req, res, next) => {
      const prefix = Object.keys(dirs).find(p => req.url.startsWith(p))
      if (!prefix) return next()
      const [dir, ext] = dirs[prefix]
      const name = decodeURIComponent(req.url.slice(prefix.length).split('?')[0])
      const file = join(root, dir, name)
      if (!/^\d{4,5}\.(webp|mp4)$/.test(name) || !name.endsWith(ext) || !existsSync(file)) { res.statusCode = 404; return res.end() }
      res.setHeader('Content-Type', ext === '.mp4' ? 'video/mp4' : 'image/webp')
      res.end(readFileSync(file))
    })
  }
}

// Optional web analytics (Umami). Injected only when BOTH vars are set at build time,
// so a plain `npm run build` — and every self-hosted install — stays telemetry-free.
// Set for the public instance: VITE_UMAMI_SRC=https://stats.example/script.js VITE_UMAMI_ID=<uuid>
const umamiSrc = process.env.VITE_UMAMI_SRC
const umamiId = process.env.VITE_UMAMI_ID

const umami = {
  name: 'forklift-umami',
  transformIndexHtml() {
    if (!umamiSrc || !umamiId) return
    return [{
      tag: 'script',
      attrs: { defer: true, src: umamiSrc, 'data-website-id': umamiId },
      injectTo: 'head'
    }]
  }
}

// The service worker's cache is named after the build (public/sw.js carries a `__BUILD__`
// placeholder): a deploy is then a new worker with its own cache, and the previous build's
// shell and chunks are dropped on activate instead of piling up under one fixed name. The
// stamp is a hash of the built index.html — it changes exactly when the bundle does.
// The directory is the one this build wrote to (`--outDir` included), not a fixed ./dist/: a
// build into a private outDir left `__BUILD__` unstamped in its sw.js.
// The worker also gets the build's code that loads on demand (`__LAZY__`, scripts/sw-stamp.mjs),
// so it is there offline before the page has ever needed it.
// main.ts loads the app (start.tsx) with a dynamic import, after Temporal is there. Its chunks are
// then only asked for once main.ts has run: one round trip more than when the app was the entry
// itself. index.html preloads them instead, so they download beside main.ts as they used to.
const appPreload = {
  name: 'forklift-app-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      if (!bundle) return []
      const chunks = Object.values(bundle).filter(c => c.type === 'chunk')
      const start = chunks.find(c => c.facadeModuleId?.endsWith('/src/start.tsx'))
      if (!start) return []
      const byName = new Map(chunks.map(c => [c.fileName, c]))
      const files = new Set()
      const walk = c => {
        if (files.has(c.fileName)) return
        files.add(c.fileName)
        for (const f of c.imports) if (byName.has(f)) walk(byName.get(f))
      }
      walk(start)
      // Their stylesheets too, as links, the way the entry's own were: the page has its styles
      // before the app draws (the boot screen's are inline in index.html).
      const css = [...files].flatMap(f => [...(byName.get(f).viteMetadata?.importedCss ?? [])])
      return [
        ...css.filter(f => !html.includes(f)).map(f => ({ tag: 'link', attrs: { rel: 'stylesheet', crossorigin: true, href: './' + f }, injectTo: 'head' })),
        ...[...files].filter(f => !html.includes(f)).map(f => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + f }, injectTo: 'head' }))
      ]
    }
  }
}

let outDir = fileURLToPath(new URL('./dist/', import.meta.url))
let lazy = []
const swStamp = {
  name: 'forklift-sw-stamp',
  apply: 'build',
  configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
  generateBundle(_, bundle) { lazy = lazyAssets(bundle) },
  closeBundle() {
    const html = join(outDir, 'index.html'), sw = join(outDir, 'sw.js')
    if (!existsSync(html) || !existsSync(sw)) return
    const stamp = createHash('sha256').update(readFileSync(html)).digest('hex').slice(0, 10)
    writeFileSync(sw, stampSw(readFileSync(sw, 'utf8'), { stamp, lazy }))
  }
}

// The phone flavour says so in its index.html. A web build that ran into the same dist/ between
// the mobile build and `cap sync` (two builds in one worktree) shipped the web shell inside an
// APK: no Android-only settings, a service worker, the browser sign-in. scripts/check-mobile-bundle.mjs
// reads this tag in the synced copy after `cap sync` and fails the build without it.
// The phone flavour also keeps zooming off (src/lib/viewport-zoom.ts): the web build lets people
// pinch, the Capacitor apps stay as they were.
const flavor = {
  name: 'forklift-flavor',
  transformIndexHtml(html) {
    if (process.env.VITE_MOBILE !== '1') return
    return { html: mobileViewport(html), tags: [{ tag: 'meta', attrs: { name: 'forklift-flavor', content: 'mobile' }, injectTo: 'head' }] }
  }
}

// The version shown in Settings and asked for on every bug report, inlined at build time so no
// runtime fetch is involved. APP_BUILD is the release being built (the Release workflow sets it
// for the images and the APK). package.json's version is not ForkLift's (0.1.0 showed upstream's
// "1.4.6+0.1.0"): it only marks a build that is not a release.
const pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const appVersion = process.env.APP_BUILD || pkgVersion

// TRIAL (#102): VITE_DATA_LAYER=db builds and tests the app with the gym records on TanStack DB.
const dataLayer =
  process.env.VITE_DATA_LAYER === 'db'
    ? [{ find: /^(\.|.*\/store)\/gym-records\.ts$/, replacement: '$1/gym-records.db.ts' }]
    : []

export default defineConfig({
  resolve: { alias: dataLayer },
define: { __APP_VERSION__: JSON.stringify(appVersion) },
  plugins: [react(), umami, flavor, swStamp, catalogueMedia, appPreload],
  base: './',
  server: {
    // The app imports a few files from outside frontend/; vite build and vitest already reach them,
    // the dev server needs to be told the workspace is wider than frontend/.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: backend, changeOrigin: true, headers: { Origin: apiOrigin } },
      ...(media ? {
        '/exercise-media': { target: media, changeOrigin: true }
      } : {})
    }
  },
  // The iOS app's deployment target is 15.5 (ios/App), so its WebView is Safari 15.5, and the web
  // app follows the same floor. Vite's own default is Safari 16.4: syntax newer than 15.5 went out
  // unlowered and one regex lookbehind kept 1.4.2 on its splash there. What the transpiler cannot
  // lower, scripts/check-bundle-syntax.mjs catches (its test builds the bundle).
  build: { chunkSizeWarningLimit: 1500, target: ['safari15', 'chrome100', 'firefox100', 'edge100'] },
  // Gives happy-dom tests a working localStorage on Node 24+ (#733).
  test: { setupFiles: ['./src/test-setup.js'] }
})
