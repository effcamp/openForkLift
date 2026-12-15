#!/usr/bin/env node
// Render the PDF exports of a stress-test profile (scripts/pdf/fixture.mjs) with headless Chrome,
// in one or more paper sizes, and (with --check) assert that no exercise block, chart or
// list row is split across a page, that no heading is left alone at the bottom of a page and that
// nothing runs past the page edge. The check reads the PDF itself (scripts/pdf/check-pdf.py, PyMuPDF):
// the documents are rendered with invisible probe marks at the top and bottom of every block that
// must stay whole, and the check finds the page each mark landed on.
//
//   node scripts/pdf/render-samples.mjs --out /tmp/pdf [--paper A4,Letter] [--check] [--png]
//
// Needs Node 22, a Chrome (CHROME=… or the Puppeteer cache) and, for --check/--png, python3 with
// PyMuPDF (pip install pymupdf). Runs one browser, one page at a time: light on the machine.
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { launchChrome } from './chrome-pdf.mjs'
import { addStressCase, STRESS_WORKOUT_ID } from './fixture.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../..')
const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name)
  return i < 0 ? def : process.argv[i + 1]
}
const flag = name => process.argv.includes('--' + name)
const out = resolve(arg('out', join(root, 'pdf-samples')))
const papers = arg('paper', 'A4').split(',').filter(Boolean)
const only = arg('only', '')
const owner = arg('owner', 'Ana Duarte')
mkdirSync(out, { recursive: true })

const server = await createServer({
  root, configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
  define: { __APP_VERSION__: JSON.stringify('dev') },
})
const load = p => server.ssrLoadModule(p)
const { registerCustom } = await load('/src/lib/exercises.ts')
const { buildDemoState } = await load('/src/lib/demoSeed.ts')
const report = await load('/src/lib/report-print.ts')

// A fixed "now" keeps the samples comparable from run to run.
const S = addStressCase(buildDemoState())
registerCustom(S.customEx)
const W = S.workouts.find(w => w.id === STRESS_WORKOUT_ID)

const docs = [
  ['workout', () => report.workoutPrintHTML(S, W, { owner, probe: true })],
  ['report-7d', () => report.reportPrintHTML(S, { range: '7d', owner, probe: true })],
  ['report-4w', () => report.reportPrintHTML(S, { range: '4w', owner, probe: true })],
  ['report-3m', () => report.reportPrintHTML(S, { range: '3m', owner, probe: true })],
]

const chrome = await launchChrome()
const made = []
try {
  for (const [name, html] of docs) {
    if (only && !only.split(',').includes(name)) continue
    const file = join(out, `${name}.html`)
    writeFileSync(file, html())
    for (const paper of papers) {
      const pdf = join(out, `${name}-${paper}.pdf`)
      await chrome.print('file://' + file, pdf, { paper })
      made.push(pdf)
      console.log('wrote', pdf)
    }
  }
} finally {
  await chrome.close()
  await server.close()
}

if (flag('check') || flag('png')) {
  const args = [join(here, 'check-pdf.py'), ...(flag('png') ? ['--png'] : []), ...(flag('check') ? [] : ['--no-check']), ...made]
  const r = spawnSync('python3', args, { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
