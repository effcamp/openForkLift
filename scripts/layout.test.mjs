// Holds the repo's shape (CLAUDE.md, "Where things live"): code under src/, and apps and services that
// import packages, never the other way round or each other.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './env.mjs'

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').filter(f => f && existsSync(join(repoRoot, f)))
const isCode = f => /\.(m|c)?[jt]sx?$/.test(f)
const code = files.filter(f => f.startsWith('src/') && isCode(f))
// src/<kind>/<name>: one package each.
const packageOf = f => f.split('/').slice(0, 3).join('/')
const inTest = f => /\/test\/|\.test[.-]|\.bench\./.test(f)

const IMPORT = /^(?:import|export)\s+(type\s+)?(?:[^'";=()]*?\sfrom\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm
const importsOf = f => [...readFileSync(join(repoRoot, f), 'utf8').matchAll(IMPORT)].map(m => ({ type: !!m[1], spec: m[2] ?? m[3] }))

// The one door between an app and a service: the API's router, for its types (how tRPC works).
const ROUTER = 'src/services/api/trpc/router.ts'

void test('code is under src/, apart from the repo\'s own scripts and the e2e tests', () => {
  assert.deepEqual(files.filter(f => isCode(f) && !/^(src|scripts|e2e|\.claude)\//.test(f)), [])
})

void test('a package has no src/ folder of its own', () => {
  assert.deepEqual(files.filter(f => /^src\/(?!apps\/android\/)[^/]+\/[^/]+\/src\//.test(f)), [])
})

void test('no relative import leaves its package, but for the type of the API\'s router', () => {
  const bad = []
  for (const f of code.filter(f => !inTest(f))) {
    for (const { type, spec } of importsOf(f)) {
      if (!spec.startsWith('.')) continue
      const target = normalize(join(dirname(f), spec))
      if (packageOf(target) !== packageOf(f) && !(type && target === ROUTER)) bad.push(`${f} imports ${target}`)
    }
  }
  assert.deepEqual(bad, [])
})

void test('only packages are imported by name, and each is in the importer\'s package.json', () => {
  const bad = []
  const declared = new Map()
  for (const f of code) {
    const pkg = packageOf(f)
    if (!declared.has(pkg)) {
      const p = JSON.parse(readFileSync(join(repoRoot, pkg, 'package.json'), 'utf8'))
      declared.set(pkg, { name: p.name, prod: p.dependencies ?? {}, dev: p.devDependencies ?? {} })
    }
    const { name, prod, dev } = declared.get(pkg)
    for (const { spec } of importsOf(f)) {
      const dep = /^@forklift\/[^/]+/.exec(spec)?.[0]
      if (!dep || dep === name) continue
      if (!existsSync(join(repoRoot, 'src/packages', dep.slice('@forklift/'.length)))) bad.push(`${f} imports ${dep}, which is not in src/packages`)
      else if (!prod[dep] && !(inTest(f) && dev[dep])) bad.push(`${f} imports ${dep}: add it to ${pkg}/package.json`)
    }
  }
  assert.deepEqual(bad, [])
})

// The exercise catalogue was core's own data until it became a package (#252); it needs nothing either.
const CORE_MAY_IMPORT = new Set(['@forklift/exercise-catalogue'])
void test('core needs nothing but itself and the exercise catalogue', () => {
  const bad = code.filter(f => f.startsWith('src/packages/core/') && !inTest(f))
    .flatMap(f => importsOf(f).filter(i => !i.spec.startsWith('.') && !CORE_MAY_IMPORT.has(i.spec)).map(i => `${f} imports ${i.spec}`))
  assert.deepEqual(bad, [])
})

// Servers download the compose file by its path on the release branch, so the old path keeps a copy for
// a release after the move (docs/UPGRADING.md). Delete this test with the copy.
void test('the compose file at its old path is the one in deploy/, but for its header and build: folder', () => {
  const now = readFileSync(join(repoRoot, 'deploy/docker-compose.yml'), 'utf8')
  const copy = readFileSync(join(repoRoot, 'apps/gym/docker-compose.yml'), 'utf8')
  const header = copy.slice(0, copy.indexOf('# openForkLift: images are ours'))
  assert.match(header, /moved to deploy\/docker-compose\.yml/)
  assert.equal(copy.slice(header.length).replaceAll('context: ../..\n', 'context: ..\n'), now)
})

// GitHub's anchor for a heading.
const anchor = h => h.trim().toLowerCase().replace(/`|\*|\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

void test('links between the guides point at files and headings that exist', () => {
  const bad = []
  for (const f of files.filter(f => f.endsWith('.md'))) {
    const text = readFileSync(join(repoRoot, f), 'utf8').replace(/^\s*```[\s\S]*?^\s*```/gm, '')
    for (const [, to] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/.test(to)) continue
      const [path, hash] = to.split('#')
      const target = path ? normalize(join(dirname(f), path)) : f
      if (!existsSync(join(repoRoot, target))) bad.push(`${f}: ${to}`)
      else if (hash && target.endsWith('.md')) {
        const headings = [...readFileSync(join(repoRoot, target), 'utf8').matchAll(/^#+ (.+)$/gm)].map(m => anchor(m[1]))
        if (!headings.includes(hash)) bad.push(`${f}: ${to} (no such heading)`)
      }
    }
  }
  assert.deepEqual(bad, [])
})
