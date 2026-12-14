#!/usr/bin/env node
// Moves JavaScript files to TypeScript (apps/gym/docs/dev/TYPESCRIPT.md) and updates whatever
// names them, across the whole repo: `git mv x.js x.ts` (`.jsx` to `.tsx`, or `--tsx=<file>` for
// a `.js` file that holds JSX), then every relative import, `vi.mock`, dynamic import and `new URL`
// that resolves to a moved file, an index.html's root-absolute `/src/main.jsx`, the bare file
// names in apps/gym/mcp/scripts/check-node-loadable.mjs, and path mentions in comments and docs (`lib/history.js`) where that path names only one file.
//
//   node scripts/ts-rename.mjs apps/gym/frontend/src/lib/format.ts apps/gym/frontend/src/lib/onerm.js
//   node scripts/ts-rename.mjs --dry-run <files>     # print what would change
//   node scripts/ts-rename.mjs --tsx=src/lib/x.js <files>   # x.js holds JSX: x.tsx
//
// It only renames and rewrites names: the types are yours to add.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const tsx = new Set(args.filter(a => a.startsWith('--tsx=')).map(a => a.slice(6)))
const files = [...args.filter(a => !a.startsWith('--')), ...tsx]
if (!files.length) {
  console.error('usage: node scripts/ts-rename.mjs [--dry-run] [--tsx=<file.js>]... <file.js|file.jsx>...')
  process.exit(2)
}

const rel = p => relative(root, resolve(p)).split('\\').join('/')
const tsxFiles = new Set([...tsx].map(rel))
const moves = new Map() // old repo path -> new repo path
for (const f of files) {
  const from = rel(f)
  if (!existsSync(join(root, from))) throw new Error(`no such file: ${from}`)
  const m = /\.(jsx?)$/.exec(from)
  if (!m) throw new Error(`not a .js or .jsx file: ${from}`)
  const ext = m[1] === 'jsx' || tsxFiles.has(from) ? '.tsx' : '.ts'
  const to = from.replace(/\.jsx?$/, ext)
  // Checked before anything moves: a run that stopped halfway would leave imports pointing nowhere.
  if (existsSync(join(root, to))) throw new Error(`${to} already exists`)
  moves.set(from, to)
}

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
const CODE = /\.(m?[jt]sx?|cjs|cts)$/
const TEXT = /\.(m?[jt]sx?|cjs|cts|md|json|ya?ml|sh|html)$|(^|\/)Dockerfile[^/]*$/

// A mention like `lib/history.js` is rewritten only when no other tracked file ends the same way.
const suffixOf = p => p.split('/').slice(-2).join('/')
const suffixCount = new Map()
for (const p of tracked) suffixCount.set(suffixOf(p), (suffixCount.get(suffixOf(p)) ?? 0) + 1)

const changed = new Map()
for (const file of tracked) {
  if (!TEXT.test(file) || file.endsWith('pnpm-lock.yaml') || file === 'oxlint-baseline.json') continue
  const full = join(root, file)
  if (!existsSync(full)) continue
  const before = readFileSync(full, 'utf8')
  let text = before
  const dir = posix.dirname(file)
  if (CODE.test(file)) {
    // Relative specifiers in quotes or backticks: './x.js', '../lib/x.js'.
    text = text.replace(/(['"`])(\.{1,2}\/[^'"`\n]*?\.jsx?)\1/g, (all, q, spec) => {
      const target = posix.normalize(posix.join(dir, spec))
      const to = moves.get(target)
      return to ? q + spec.replace(/\.jsx?$/, to.slice(to.lastIndexOf('.'))) + q : all
    })
  }
  if (file.endsWith('.html')) {
    // Vite's root-absolute entry: '/src/main.jsx' from the folder index.html is in.
    text = text.replace(/(['"])(\/[^'"\n]*?\.jsx?)\1/g, (all, q, spec) => {
      const to = moves.get(posix.normalize(posix.join(dir, spec)))
      return to ? q + spec.replace(/\.jsx?$/, to.slice(to.lastIndexOf('.'))) + q : all
    })
  }
  if (file === 'apps/gym/mcp/scripts/check-node-loadable.mjs') {
    for (const [from, to] of moves) {
      if (posix.dirname(from) !== 'apps/gym/frontend/src/lib') continue
      text = text.split(`'${posix.basename(from)}'`).join(`'${posix.basename(to)}'`)
    }
  }
  for (const [from, to] of moves) {
    const suffix = suffixOf(from)
    if (suffixCount.get(suffix) !== 1) continue
    const esc = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(`(^|[^\\w./-])((?:[\\w.-]+/)*${esc})(?![\\w])`, 'g'), (all, pre, path) => {
      return pre + path.slice(0, -suffix.length) + suffixOf(to)
    })
  }
  if (text !== before) changed.set(file, text)
}

for (const [from, to] of moves) {
  console.log(`${dry ? 'would move' : 'move'}  ${from} -> ${basename(to)}`)
  if (!dry) execFileSync('git', ['mv', from, to], { cwd: root })
}
for (const [file, text] of changed) {
  const target = moves.get(file) ?? file
  console.log(`${dry ? 'would update' : 'update'}  ${target}`)
  if (!dry) writeFileSync(join(root, target), text)
}
