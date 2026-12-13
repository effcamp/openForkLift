// Layered environment loading for local development. No dependencies: Node's own util.parseEnv.
//
// Layers, lowest priority first (a later layer overrides an earlier one):
//   1. .env                      committed defaults, never secrets
//   2. .env.runner               reserved for CI; not loaded yet (see docs/ENV.md)
//   3. <main checkout>/.env.local  shared by every worktree of this clone (secrets set once)
//   4. .env.local                this checkout's own overrides and secrets (gitignored)
//   5. the shell's own environment, so `DATA_DIR=/tmp/x npm run dev:gym-api` still wins
//      (for a scoped name, override the scoped one: `GYM_API__PORT=4000 npm run dev:gym-api`)
//
// Then two steps make one file work for several services:
//   - `${NAME}` and `${NAME:-fallback}` in a value are expanded against the merged result, so an
//     override of GYM_API__PORT in .env.local also moves every URL built from it.
//   - Scoped names: `<SCOPE>__NAME` (double underscore) is handed to the service of that scope as
//     plain NAME, and beats an unscoped NAME. That is how two services that both read PORT or
//     SESSION_DAYS get different values from the same file.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'

/** Root of this checkout (the worktree, when run from one). */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Root of the main checkout this worktree belongs to, or null when we are the main checkout. */
export function mainCheckoutRoot(root = repoRoot) {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    const main = dirname(common)
    return resolve(main) === resolve(root) ? null : main
  } catch {
    return null
  }
}

/** The files that are read, lowest priority first, whether or not they exist. */
export function envFiles(root = repoRoot, main = mainCheckoutRoot(root)) {
  const files = [join(root, '.env')]
  if (main) files.push(join(main, '.env.local'))
  files.push(join(root, '.env.local'))
  return files
}

function readLayer(file) {
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
}

const REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g

/** Expands ${NAME} / ${NAME:-fallback} in every value, following references up to a fixed depth. */
export function expand(vars) {
  const out = { ...vars }
  for (let pass = 0; pass < 10; pass++) {
    let changed = false
    for (const [k, v] of Object.entries(out)) {
      if (typeof v !== 'string' || !v.includes('${')) continue
      const next = v.replace(REF, (_, name, fallback) => {
        const val = out[name]
        return val === undefined || val === '' ? (fallback ?? '') : val
      })
      if (next !== v) { out[k] = next; changed = true }
    }
    if (!changed) break
  }
  return out
}

/**
 * Merges the layers into one object. `shell` is the process environment, which wins over every
 * file; pass {} to see only what the files say.
 */
export function loadLayers({ root = repoRoot, main, shell = process.env } = {}) {
  const files = envFiles(root, main === undefined ? mainCheckoutRoot(root) : main)
  const merged = {}
  for (const f of files) Object.assign(merged, readLayer(f))
  Object.assign(merged, shell)
  return { files: files.filter(existsSync), vars: expand(merged) }
}

/**
 * The environment one service sees: every unscoped variable, with `<scope>__NAME` copied over
 * NAME. Variables scoped to other services are left in place (harmless, and useful for URLs).
 * `paths` names variables holding a path relative to the repo root; they are made absolute so the
 * service can run from its own folder. A `pglite:` prefix is kept.
 */
export function forScope(vars, scope, { root = repoRoot, paths = [] } = {}) {
  const out = { ...vars }
  if (scope) {
    const prefix = `${scope}__`
    for (const [k, v] of Object.entries(vars)) {
      if (k.startsWith(prefix) && k.length > prefix.length) out[k.slice(prefix.length)] = v
    }
  }
  for (const name of paths) {
    const v = out[name]
    if (!v) continue
    const m = /^(pglite:)(.*)$/.exec(v)
    const [pre, p] = m ? [m[1], m[2]] : ['', v]
    if (pre && (p.startsWith('memory') || p === '')) continue
    if (!isAbsolute(p)) out[name] = pre + resolve(root, p)
  }
  return out
}

/** Scope name for a service id: gym-api → GYM_API. */
export const scopeOf = (id) => id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')

/** Names whose values `env:print` hides. */
export const looksSecret = (name) => /(^|_)(SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY)$/i.test(name)

/** A URL with credentials in it (postgres://user:pass@host). */
export const hasCredentials = (value) => /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]+@/i.test(value)
