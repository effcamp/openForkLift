#!/usr/bin/env node
// Compares two runs of scripts/bench.mjs: `node scripts/bench-compare.mjs baseline after [> docs/perf/x.md]`.
// Reads docs/perf/<label>.json and prints a Markdown table of medians, sizes and CI job times.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../docs/perf')
const labels = process.argv.slice(2)
const files = labels.map(l => join(dir, `${l}.json`))
if (labels.length !== 2 || !files.every(f => existsSync(f))) {
  console.error('usage: node scripts/bench-compare.mjs <before-label> <after-label> (docs/perf/<label>.json must exist)')
  process.exit(2)
}
const [a, b] = files.map(f => JSON.parse(readFileSync(f, 'utf8')))

// Percent change; for times, also "N× faster/slower" once it's at least double.
const change = (x, y, time = true) => {
  if (x == null || y == null || x === 0) return ''
  const pct = Math.round(((y - x) / x) * 100)
  const ratio = y > 0 ? x / y : Infinity
  const times = !time ? '' : ratio >= 2 ? ` (${ratio.toFixed(1)}× faster)` : ratio <= 0.5 ? ` (${(1 / ratio).toFixed(1)}× slower)` : ''
  return `${pct > 0 ? '+' : ''}${pct}%${times}`
}
const cell = r => (!r ? '' : (r.skipped ?? (r.failed ? 'failed' : `${r.median} s`)))

const out = [`# ${a.label} → ${b.label}`, '', `\`${a.commit}\` (${a.date.slice(0, 10)}) → \`${b.commit}\` (${b.date.slice(0, 10)}). Wall clock medians on the same machine.`, '', `| Task | ${a.label} | ${b.label} | Change |`, '|---|---:|---:|---:|']
const names = [...new Set([...a.results, ...b.results].map(r => r.name))]
for (const name of names) {
  const x = a.results.find(r => r.name === name)
  const y = b.results.find(r => r.name === name)
  out.push(`| ${name} | ${cell(x)} | ${cell(y)} | ${change(x?.median, y?.median)} |`)
}

const sizeRows = [
  { label: 'Web JS (raw)', get: s => s.web?.jsKB, unit: 'KB' },
  { label: 'Web JS (gzip)', get: s => s.web?.jsGzipKB, unit: 'KB' },
  { label: 'Web JS (brotli)', get: s => s.web?.jsBrotliKB, unit: 'KB' },
  { label: 'Web CSS (gzip)', get: s => s.web?.cssGzipKB, unit: 'KB' },
  { label: 'APK', get: s => s.apkMB, unit: 'MB' }
]
const images = [...new Set([...a.results, ...b.results].filter(r => r.imageMB).map(r => r.name))]
out.push('', '| Size | ' + a.label + ' | ' + b.label + ' | Change |', '|---|---:|---:|---:|')
for (const { label, get, unit } of sizeRows) {
  const x = get(a.sizes ?? {})
  const y = get(b.sizes ?? {})
  if (x != null || y != null) out.push(`| ${label} | ${String(x ?? '')} ${unit} | ${String(y ?? '')} ${unit} | ${change(x, y, false)} |`)
}
for (const name of images) {
  const x = a.results.find(r => r.name === name)?.imageMB
  const y = b.results.find(r => r.name === name)?.imageMB
  out.push(`| ${name.replace(' (no cache)', '')} | ${x ?? ''} MB | ${y ?? ''} MB | ${change(x, y, false)} |`)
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
