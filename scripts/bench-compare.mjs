#!/usr/bin/env node
// Compares two runs of scripts/bench.mjs: `node scripts/bench-compare.mjs baseline after [> docs/perf/x.md]`.
// Reads docs/perf/<label>.json and prints a Markdown table of medians, sizes and CI job times.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../docs/perf')
const [a, b] = process.argv.slice(2).map(l => JSON.parse(readFileSync(join(dir, `${l}.json`), 'utf8')))
if (!a || !b) {
  console.error('usage: node scripts/bench-compare.mjs <before-label> <after-label>')
  process.exit(2)
}

const change = (x, y) => {
  if (x == null || y == null) return ''
  if (x === 0) return ''
  const pct = Math.round(((y - x) / x) * 100)
  const times = y > 0 && x / y >= 2 ? ` (${(x / y).toFixed(1)}× faster)` : ''
  return `${pct > 0 ? '+' : ''}${pct}%${times}`
}
const cell = r => (!r ? '' : r.skipped ? r.skipped : r.failed ? 'failed' : `${r.median} s`)

const out = [`# ${a.label} → ${b.label}`, '', `\`${a.commit}\` (${a.date.slice(0, 10)}) → \`${b.commit}\` (${b.date.slice(0, 10)}). Wall clock medians on the same machine.`, '', `| Task | ${a.label} | ${b.label} | Change |`, '|---|---:|---:|---:|']
const names = [...new Set([...a.results, ...b.results].map(r => r.name))]
for (const name of names) {
  const x = a.results.find(r => r.name === name)
  const y = b.results.find(r => r.name === name)
  out.push(`| ${name} | ${cell(x)} | ${cell(y)} | ${change(x?.median, y?.median)} |`)
}

const sizeRows = [
  ['Web JS (raw)', s => s.web?.jsKB, 'KB'],
  ['Web JS (gzip)', s => s.web?.jsGzipKB, 'KB'],
  ['Web JS (brotli)', s => s.web?.jsBrotliKB, 'KB'],
  ['Web CSS (gzip)', s => s.web?.cssGzipKB, 'KB'],
  ['APK', s => s.apkMB, 'MB']
]
const images = [...new Set([...a.results, ...b.results].filter(r => r.imageMB).map(r => r.name))]
out.push('', '| Size | ' + a.label + ' | ' + b.label + ' | Change |', '|---|---:|---:|---:|')
for (const [label, get, unit] of sizeRows) {
  const x = get(a.sizes ?? {})
  const y = get(b.sizes ?? {})
  if (x != null || y != null) out.push(`| ${label} | ${x ?? ''} ${unit} | ${y ?? ''} ${unit} | ${change(x, y)} |`)
}
for (const name of images) {
  const x = a.results.find(r => r.name === name)?.imageMB
  const y = b.results.find(r => r.name === name)?.imageMB
  out.push(`| ${name.replace(' (no cache)', '')} | ${x ?? ''} MB | ${y ?? ''} MB | ${change(x, y)} |`)
}

if (a.ci?.jobs && b.ci?.jobs && a.ci.runId !== b.ci.runId) {
  out.push('', `| Release job | run ${a.ci.runId} | run ${b.ci.runId} | Change |`, '|---|---:|---:|---:|')
  out.push(`| whole run (wall) | ${a.ci.wallSeconds} s | ${b.ci.wallSeconds} s | ${change(a.ci.wallSeconds, b.ci.wallSeconds)} |`)
  for (const name of new Set([...a.ci.jobs, ...b.ci.jobs].map(j => j.name))) {
    const x = a.ci.jobs.find(j => j.name === name)?.seconds
    const y = b.ci.jobs.find(j => j.name === name)?.seconds
    out.push(`| ${name} | ${x ?? ''} | ${y ?? ''} | ${change(x, y)} |`)
  }
}
console.log(out.join('\n'))
