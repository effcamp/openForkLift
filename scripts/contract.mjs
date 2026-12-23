#!/usr/bin/env node
// The API contract: a snapshot of what the app and the server say to each other, compared with the last
// release's (docs/API_CONTRACT.md).
//
//   pnpm contract                      writes the snapshot; notes a breaking change by itself
//   pnpm contract --breaking "<what>"  notes one the snapshot cannot see (a field that changed meaning)
//   pnpm contract --since <ref>       compares with another commit or tag than the last release
//   pnpm contract --check              CI: fails when either file is not up to date
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
// TypeScript 7 has no JavaScript API; 6 reads the same types and has one.
import ts from 'typescript-api'
import { breakingChanges } from './contract-diff.mjs'
import { repoRoot } from './env.mjs'
import { latestStableTag } from './release-version.mjs'

const API = join(repoRoot, 'src/services/api')
const SNAPSHOT = 'src/packages/contract/api.json'
const BREAKING = 'src/packages/contract/breaking.ts'
// What only the MCP server and people's own scripts call, with a scoped token. The MCP server is updated
// together with the API, so a change here is no reason for the app to stop syncing.
const NOT_THE_APP = /^token[A-Z]/
// Calls that were taken away and that no app with the server's contract number ever made: only older ones, which the
// server turned away already. Taking them away breaks nobody, so it is no reason for a new number. Proof, before one goes
// in here: `git grep` for it in the app of every release since the last line of breaking.ts. One can go out of the
// list once a release is without the call.
const NOBODY_CALLS = [
  'sync.pull', // v0.71.4 and before; from v1.0.0 on the app has only sync.exchange (#502)
  'sync.push'
]

/** One order on every machine. */
const byText = (a, b) => (String(a) < String(b) ? -1 : 1)

// ---------------------------------------------------------------- inputs: the Zod schemas --

async function inputs() {
  const { z } = await import(createRequire(join(API, 'package.json')).resolve('zod'))
  const { appRouter } = await import(join(API, 'trpc/router.ts'))
  const out = {}
  for (const [path, p] of Object.entries(appRouter._def.procedures)) {
    if (NOT_THE_APP.test(path)) continue
    const schemas = p._def.inputs
    if (schemas.length > 1) throw new Error(`${path}: more than one .input(); teach scripts/contract.mjs to join them`)
    // What the caller sends, before defaults; a custom check has no JSON Schema and is left out.
    out[path] = { type: p._def.type, input: schemas[0] ? plain(z.toJSONSchema(schemas[0], { io: 'input', unrepresentable: 'any' })) : null }
  }
  return out
}

/** Without the words, which may change freely, and with the keys in one order. */
function plain(v, key = '') {
  if (Array.isArray(v)) return key === 'required' || key === 'enum' ? v.toSorted(byText) : v.map(x => plain(x))
  if (!v || typeof v !== 'object') return v
  const names = key === 'properties' || key === '$defs'
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => names || !['$schema', 'description', 'title', 'default', 'examples'].includes(k))
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => [k, plain(x, names ? '' : k)])
  )
}

// ---------------------------------------------------- outputs and records: the types --

function types(paths) {
  const entry = join(API, '__contract.ts') // only in memory
  const source = `import type { AppRouterOutputs } from './trpc/router.ts'
import type { State } from '@forklift/core/model'
export type Outputs = {
${paths.map(p => `  ${JSON.stringify(p)}: AppRouterOutputs${p.split('.').map(k => `[${JSON.stringify(k)}]`).join('')}`).join('\n')}
}
export type Records = State
`
  // An optional field is one that may be missing, not one that may hold `undefined`: JSON has no such value.
  const config = ts.getParsedCommandLineOfConfigFile(join(API, 'tsconfig.json'), { exactOptionalPropertyTypes: true }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')) } })
  const options = { ...config.options, noEmit: true }
  const host = ts.createCompilerHost(options)
  const real = { ...host }
  host.fileExists = f => f === entry || real.fileExists(f)
  host.readFile = f => (f === entry ? source : real.readFile(f))
  host.getSourceFile = (f, v, ...rest) => (f === entry ? ts.createSourceFile(f, source, v) : real.getSourceFile(f, v, ...rest))
  const program = ts.createProgram([entry, ...config.fileNames], options, host)
  const file = program.getSourceFile(entry)
  const errors = program.getSemanticDiagnostics(file)
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, { getCurrentDirectory: () => repoRoot, getCanonicalFileName: f => f, getNewLine: () => '\n' }))
  const checker = program.getTypeChecker()
  const { defs, shape } = walker(checker, file)
  const typeNamed = n => checker.getTypeAtLocation(file.statements.find(s => ts.isTypeAliasDeclaration(s) && s.name.text === n).name)
  const outputs = Object.fromEntries(checker.getPropertiesOfType(typeNamed('Outputs')).map(p => [p.name, shape(checker.getTypeOfSymbol(p))]))
  return { outputs, records: shape(typeNamed('Records')), $defs: defs }
}

/** TypeScript types as the JSON they become. A type that holds itself goes in `defs`. */
function walker(checker, at) {
  const F = ts.TypeFlags
  const defs = {}
  const open = [] // the types being walked, outermost first
  const names = new Map()
  const union = (parts) => {
    const seen = new Map()
    for (const p of parts) for (const o of p.anyOf ?? [p]) seen.set(JSON.stringify(o), o)
    if ([...seen.values()].some(o => !Object.keys(o).length)) return {}
    const all = [...seen.keys()].toSorted(byText).map(k => seen.get(k))
    const values = all.filter(o => 'const' in o).map(o => o.const)
    const rest = all.filter(o => !('const' in o))
    const joined = values.length > 1 ? [{ enum: values }, ...rest] : all
    return joined.length === 1 ? joined[0] : { anyOf: joined }
  }
  const shape = t => {
    if (t.flags & (F.Any | F.Unknown)) return {}
    if (t.flags & F.Null) return { type: 'null' }
    if (t.flags & (F.Undefined | F.Void | F.Never)) return { type: 'undefined' }
    if (t.flags & F.BooleanLiteral) return { const: checker.typeToString(t) === 'true' }
    if (t.flags & F.Boolean) return { type: 'boolean' }
    if (t.flags & (F.StringLiteral | F.NumberLiteral)) return { const: t.value }
    if (t.flags & F.StringLike) return { type: 'string' }
    if (t.flags & F.NumberLike) return { type: 'number' }
    if (t.isUnion()) {
      const parts = t.types.map(shape)
      const both = parts.some(p => p.const === true) && parts.some(p => p.const === false)
      return union(both ? [...parts.filter(p => typeof p.const !== 'boolean'), { type: 'boolean' }] : parts)
    }
    if (t.flags & F.TypeParameter) return {}
    if (open.includes(t)) {
      if (!names.has(t)) names.set(t, `${(t.aliasSymbol ?? t.symbol)?.name.replace(/\W/g, '') || 'Type'}${names.size}`)
      return { $ref: `#/$defs/${names.get(t)}` }
    }
    open.push(t)
    const s = object(t)
    open.pop()
    if (!names.has(t)) return s
    defs[names.get(t)] = s
    return { $ref: `#/$defs/${names.get(t)}` }
  }
  const object = t => {
    if (checker.isTupleType(t)) return { type: 'array', prefixItems: checker.getTypeArguments(t).map(shape) }
    if (checker.isArrayType(t)) return { type: 'array', items: shape(checker.getTypeArguments(t)[0]) }
    const properties = {}
    const required = []
    for (const p of checker.getPropertiesOfType(t).toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const type = checker.getTypeOfSymbolAtLocation(p, at)
      if (type.getCallSignatures().length) continue // JSON leaves functions out
      const s = shape(type)
      const parts = s.anyOf ?? [s]
      const kept = parts.filter(o => o.type !== 'undefined')
      if (!kept.length) continue // always undefined: never sent
      properties[p.name] = kept.length === parts.length ? s : union(kept)
      if (!(p.flags & ts.SymbolFlags.Optional) && kept.length === parts.length) required.push(p.name)
    }
    const index = checker.getIndexInfosOfType(t)[0]
    const more = index ? shape(index.type) : null
    return { type: 'object', ...(Object.keys(properties).length ? { properties } : {}), ...(required.length ? { required } : {}), ...(more && Object.keys(more).length ? { additionalProperties: more } : {}) }
  }
  return { defs, shape }
}

// --------------------------------------------------------------------------- the two files --

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })

/** The last release's tag, fetched when this clone lacks it (CI has only the commit it tests). */
function lastRelease() {
  let tags
  try {
    tags = git('ls-remote', '--tags', '--refs', 'origin', 'v*').split('\n').map(l => l.split('refs/tags/')[1] ?? '')
  } catch (e) {
    if (process.env.CI) throw e
    tags = git('tag', '--list', 'v*').split('\n') // offline
  }
  const tag = latestStableTag(tags)?.tag
  if (!tag) return null
  try {
    git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`)
  } catch {
    git('fetch', '--depth=1', '--no-tags', 'origin', `refs/tags/${tag}:refs/tags/${tag}`)
  }
  return tag
}

const fileAt = (tag, file) => {
  if (!git('ls-tree', '--name-only', tag, '--', file).trim()) return null
  return git('show', `${tag}:${file}`)
}

/** The notes in breaking.ts, one string a line. */
const notes = text => [...text.matchAll(/^ {2}'([^']*)',?$/gm)].map(m => m[1])

async function main() {
  const { values: args } = parseArgs({ options: { check: { type: 'boolean' }, breaking: { type: 'string' }, since: { type: 'string' } } })
  const procedures = await inputs()
  const { outputs, records, $defs } = types(Object.keys(procedures))
  const sorted = Object.keys(procedures).toSorted()
  const now = { procedures: Object.fromEntries(sorted.map(p => [p, { ...procedures[p], output: outputs[p] }])), records, $defs }
  // One procedure a line: short enough to keep in git, and a diff still says which one changed.
  const line = (k, v) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`
  const text = `{\n"procedures": {\n${sorted.map(p => line(p, now.procedures[p])).join(',\n')}\n},\n"records": {"type":"object","properties":{\n${Object.entries(records.properties).map(([k, v]) => line(k, v)).join(',\n')}\n}${records.required ? `,"required":${JSON.stringify(records.required)}` : ''}},\n${line('$defs', $defs)}\n}\n`
  const current = JSON.parse(text)

  const tag = args.since ?? lastRelease()
  const oldText = tag && fileAt(tag, SNAPSHOT)
  const old = oldText && JSON.parse(oldText)
  if (old)
    old.procedures = Object.fromEntries(
      Object.entries(old.procedures).filter(([name]) => current.procedures[name] || !NOBODY_CALLS.includes(name))
    )
  const changes = old ? breakingChanges(old, current) : []
  const noted = notes(readFileSync(join(repoRoot, BREAKING), 'utf8'))
  const before = oldText ? notes(fileAt(tag, BREAKING) ?? '').length : 0
  const todo = changes.length > 0 && noted.length <= before
  if (changes.length) {
    const report = `Breaking since ${tag}:\n${changes.map(c => `- ${c}`).join('\n')}`
    console.log(report)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## API contract\n\n${report}\n\nApps from before this stop syncing until they update.\n`)
  }

  if (args.check) check(text, todo, noted.length < before, tag)
  else write(text, args.breaking ?? (todo ? changes[0] + (changes.length > 1 ? ` (and ${changes.length - 1} more)` : '') : null), tag)
}

/** `--check`: fails when the snapshot is stale or a break is not noted. */
function check(text, todo, lost, tag) {
  const stale = !existsSync(join(repoRoot, SNAPSHOT)) || readFileSync(join(repoRoot, SNAPSHOT), 'utf8') !== text
  if (stale) console.error(`${SNAPSHOT} is not up to date.`)
  if (todo) console.error(`${BREAKING} does not say that this breaks older apps. Keep the old shape working, or accept the break.`)
  if (lost) console.error(`${BREAKING} lost a line it had in ${tag}.`)
  if (stale || todo || lost) {
    console.error('Run `pnpm contract` and commit what it writes (docs/API_CONTRACT.md).')
    process.exitCode = 1
  }
}

/** Writes the snapshot, and the note of a break when there is one. */
function write(text, note, tag) {
  writeFileSync(join(repoRoot, SNAPSHOT), text)
  if (!note) return
  const file = join(repoRoot, BREAKING)
  const added = `  '${`after ${tag ?? 'the start'}: ${note}`.replace(/\\/g, '/').replace(/'/g, '’').replace(/\s+/g, ' ')}'`
  writeFileSync(file, readFileSync(file, 'utf8').replace(/(\n {2}'.*')?\n?\](?= as const|$|\n)/, (_, last) => `${last ? `${last},` : ''}\n${added}\n]`))
  console.log(`Noted in ${BREAKING}: older apps will stop syncing until they update.`)
}

await main()
