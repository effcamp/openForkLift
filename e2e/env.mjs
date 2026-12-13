// Loads the repo's env files for e2e runs and the browse recorder, and works out this worktree's port.
//
// Order of precedence, highest first: variables already set in the shell, then `.env.local`
// (gitignored overrides and secrets), then `.env` (committed, non-secret defaults).
// process.loadEnvFile never overwrites a variable that is already set, so loading `.env.local`
// before `.env` gives exactly that order.
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const e2eDir = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(e2eDir, '..')
export const artifactsDir = join(e2eDir, '.artifacts')

for (const file of ['.env.local', '.env']) {
  const path = join(repoRoot, file)
  if (existsSync(path)) process.loadEnvFile(path)
}

// Every worktree runs its own app on its own port, so agents can validate in parallel.
// E2E_PORT (from the shell or the env files) wins; otherwise the port is derived from this
// checkout's path, so it is stable for a worktree and different between worktrees.
function portFor(path) {
  const n = createHash('sha256').update(path).digest().readUInt16BE(0)
  return 41000 + (n % 1000)
}

if (!process.env.E2E_PORT) process.env.E2E_PORT = String(portFor(repoRoot))
export const port = Number(process.env.E2E_PORT)
export const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`

// One browser session name per worktree for the Playwright CLI, so parallel agents never
// drive each other's browser.
export const session = process.env.PLAYWRIGHT_CLI_SESSION || `forklift-${port}`

// The app under test. For now that is the gym frontend's Vite dev server; this moves to
// apps/android when the app is restructured (PLAN.md, Phase 4).
export const appDir = join(repoRoot, 'apps/gym/frontend')
export const appCommand = `npx vite --host 127.0.0.1 --port ${port} --strictPort`
