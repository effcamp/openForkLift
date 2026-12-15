// The app's own source files, for the checks that read the code (tests that look for a pattern, and
// scripts/source-strings.mjs). The app's code sits directly in this package, beside its tests, build
// output and dependencies, so those are left out here, in one place.
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const CLIENT = dirname(import.meta.dirname)
/** The training logic, where part of the app's words and rules live. */
export const CORE = join(CLIENT, '../../packages/core')
const SKIP = new Set(['node_modules', 'dist', 'coverage', 'pdf-samples', 'public', 'resources', 'scripts', 'test'])

/** Paths under `dir`, relative to it, of the files whose name matches `name`; never a test file. */
export function sourceFiles(name, dir = CLIENT) {
  const walk = rel => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap(e => {
    const path = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : walk(path)
    return name.test(e.name) && !/\.test[.-]/.test(e.name) ? [path] : []
  })
  return walk('')
}
