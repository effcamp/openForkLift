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

void test('core needs nothing but itself', () => {
  const bad = code.filter(f => f.startsWith('src/packages/core/') && !inTest(f))
    .flatMap(f => importsOf(f).filter(i => !i.spec.startsWith('.')).map(i => `${f} imports ${i.spec}`))
  assert.deepEqual(bad, [])
})
