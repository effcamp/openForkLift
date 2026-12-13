// Builds the shell (mobile/shell) into mobile/www, the web folder Capacitor copies into the app:
// main.ts bundled by esbuild, index.html twice (the picker, and offline.html, Capacitor's errorPath
// for a server that does not load), the stylesheet and the logo.
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(mobile, 'shell')
const out = join(mobile, 'www')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
// The on-phone app (local/README.md), when it was built (node scripts/local/build.mjs) and asked
// for (--local): its files first, so the picker's own index.html and offline.html win below.
const local = join(mobile, '..', '.local-out')
if (process.argv.includes('--local')) {
  if (!existsSync(join(local, 'app-index.html')) || !existsSync(join(local, 'local/w/worker.js')) || !existsSync(join(local, 'local/seed.bundle'))) {
    console.error('the on-phone app is not built: run `node scripts/local/build.mjs` in the repository root first')
    process.exit(1)
  }
  // not the build's own leftovers (.seed-db, .app-src); the folder itself starts with a dot too
  cpSync(local, out, { recursive: true, filter: (f) => f === local || !f.split('/').pop().startsWith('.') })
  rmSync(join(out, 'index.html'), { force: true })
}
await build({ entryPoints: [join(src, 'main.ts')], bundle: true, format: 'iife', target: 'safari15', minify: true, outfile: join(out, 'main.js'), logLevel: 'warning' })
// the boot screen, the same as on the server's pages (src/lib/bootScreen.ts): its CSS as a file,
// since the shell's CSP allows no inline style
const bootJs = await build({ entryPoints: [join(mobile, '..', 'src/lib/bootScreen.ts')], bundle: true, format: 'esm', write: false, logLevel: 'warning' })
const boot = await import('data:text/javascript;base64,' + Buffer.from(bootJs.outputFiles[0].text).toString('base64'))
writeFileSync(join(out, 'boot.css'), boot.BOOT_CSS)
const html = readFileSync(join(src, 'index.html'), 'utf8').replace('<!-- boot -->', boot.BOOT_MARKUP)
if (!html.includes('id="boot"')) throw new Error('index.html has no <!-- boot --> place')
writeFileSync(join(out, 'index.html'), html)
writeFileSync(join(out, 'offline.html'), html.replace('data-mode="picker"', 'data-mode="offline"'))
for (const f of ['style.css', 'logo.png']) cpSync(join(src, f), join(out, f))
console.log('shell built into www/' + (process.argv.includes('--local') ? ' (with the on-phone app)' : ''))
