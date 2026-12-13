// Prints the brand handbook (book.py) to website/brand/kit/opennutrition-brand-guidelines.pdf with
// headless Chrome. puppeteer-core is not a dependency of this repository: point PUPPETEER_FROM at any
// package.json whose node_modules has it.
//   CHROME=/path/to/chrome INTER_DIR=/dir/with/inter-latin-{400,600,700}.woff2 \
//   PUPPETEER_FROM=/dir/with/node_modules/package.json node scripts/brand/render-book.mjs [kit-dir]
// KEEP_HTML=1 leaves the print HTML next to the PDF (.book.html) to look at it in a browser.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(process.env.PUPPETEER_FROM || path.join(here, '../../package.json'))
const puppeteer = require('puppeteer-core')
const kit = path.resolve(process.argv[2] || path.join(here, '../../website/brand/kit'))
const html = path.join(kit, '.book.html')
const pdf = path.join(kit, 'opennutrition-brand-guidelines.pdf')
fs.writeFileSync(html, execFileSync('python3', [path.join(here, 'book.py'), kit], { env: process.env, maxBuffer: 1 << 26 }))
const b = await puppeteer.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-gpu'] })
try {
  const p = await b.newPage()
  await p.goto('file://' + html, { waitUntil: 'load' })
  await p.evaluate(() => document.fonts.ready)
  await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true })
} finally {
  await b.close()
  if (!process.env.KEEP_HTML) fs.unlinkSync(html)
}
console.log('opennutrition-brand-guidelines.pdf written')
