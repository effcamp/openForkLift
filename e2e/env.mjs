// Loads the repo's env files for e2e runs and the browse recorder, and works out this worktree's port.
//
// The layers and their order come from scripts/env.mjs, the same loader the dev scripts use:
// .env < main checkout's .env.local < this checkout's .env.local < the shell. The app under test
// is the gym frontend, so it gets the GYM_WEB scope (GYM_WEB__API_TARGET reaches Vite as API_TARGET).
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { forScope, loadLayers } from '../scripts/env.mjs'
import { ensureWorktreeEnv } from '../scripts/worktree.mjs'

export const e2eDir = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(e2eDir, '..')
export const artifactsDir = join(e2eDir, '.artifacts')
export const sessionsDir = join(artifactsDir, 'sessions')

/** Makes the folder of a recorded session, in the browser or on the phone: <timestamp>-<label>. */
export function newSessionDir(label) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const dir = join(sessionsDir, [stamp, label.replace(/[^\w.-]+/g, '-')].filter(Boolean).join('-'))
  mkdirSync(dir, { recursive: true })
  return dir
}

// Every worktree runs its own app on its own port, so agents can validate in parallel. E2E_PORT
// comes from the worktree's port block in .env.local (scripts/worktree.mjs, made here if missing)
// or, in the main checkout, from .env.
ensureWorktreeEnv(repoRoot)
Object.assign(process.env, forScope(loadLayers({ root: repoRoot }).vars, 'GYM_WEB'))

if (!process.env.E2E_PORT) throw new Error('E2E_PORT is not set; it belongs in the root .env')
export const port = Number(process.env.E2E_PORT)
export const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`

// The whole stack (Postgres, the API, the app on GYM_WEB__PORT) for specs that need a server,
// such as the food tap counts: `pnpm dev:gym` from the root, with the food catalogue seeded.
export const stackPort = Number(process.env.GYM_WEB__PORT)
export const stackURL = `http://localhost:${stackPort}`
export const stackCommand = 'pnpm dev:gym'

// One browser session name per worktree for the Playwright CLI, so parallel agents never
// drive each other's browser.
export const session = process.env.PLAYWRIGHT_CLI_SESSION || `forklift-${port}`

// The app under test. For now that is the gym frontend's Vite dev server; this moves to
// apps/android when the app is restructured (PLAN.md, Phase 4).
export const appDir = join(repoRoot, 'src/apps/client')
export const appCommand = `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`
