#!/usr/bin/env node
// Runs an app's Docker Compose stack for local development with the same layered env as
// `pnpm dev` (scripts/env.mjs), so a worktree's stack uses that worktree's ports and its own
// containers and volumes (scripts/worktree.mjs).
//
//   pnpm compose:gym up -d --build            any docker compose arguments after the app
//   pnpm compose:nutrition logs -f app
//   pnpm compose:nutrition down -v
//
// It writes the merged env for that app to .data/compose/<app>.env and hands it to compose twice:
// with --env-file, for the ${…} in docker-compose.yml (ports, project name), and as the services'
// env_file (FORKLIFT_ENV_FILE). A deployment never goes through here: it runs docker compose next
// to its own .env, which the compose files still default to.

import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { forScope, loadLayers, repoRoot } from './env.mjs'
import { ensureWorktreeEnv } from './worktree.mjs'

// Names the native dev servers need but that would break a container: a container listens on its
// image's own port on all its interfaces, and keeps its data where the compose file mounts it.
const NATIVE_ONLY = ['PORT', 'HOST', 'DATA_DIR', 'DATABASE_URL', 'UPLOAD_DIR', 'API_TARGET', 'API_ORIGIN']

export const apps = {
  gym: {
    scope: 'GYM_API',
    // nginx in the web container is the one origin the browser sees.
    derive: (v) => ({
      ORIGIN: `http://localhost:${v.WEB_PORT}`,
      // The stack's own Postgres isn't published to the host, so a fixed dev password is enough.
      POSTGRES_PASSWORD: v.POSTGRES_PASSWORD || 'forklift-dev',
    }),
    // Behind the web container's nginx the api must trust its X-Forwarded-For (compose defaults to 1).
    drop: ['TRUST_PROXY'],
  },
  nutrition: {
    scope: 'NUTRITION',
    derive: (v) => ({
      APP_URL: `http://localhost:${v.APP_PORT}`,
      // The stack's own Postgres isn't published to the host, so a fixed dev password is enough.
      // Set POSTGRES_PASSWORD in .env.local to use another.
      POSTGRES_PASSWORD: v.POSTGRES_PASSWORD || 'forklift-dev',
    }),
    drop: [],
  },
}

/** The env one app's stack gets, from the env files only (the shell still wins inside compose). */
export function composeEnv(app, vars, { root = repoRoot } = {}) {
  const spec = apps[app]
  const out = forScope(vars, spec.scope)
  for (const k of [...NATIVE_ONLY, ...spec.drop]) delete out[k]
  // Each app is its own compose project, <base>_<app>, so neither treats the other's services as
  // orphans; worktree.mjs `rm` removes every project under the worktree's base name.
  const base = vars.COMPOSE_PROJECT_NAME || 'forklift'
  Object.assign(out, spec.derive(out), {
    COMPOSE_PROJECT_NAME: `${base}_${app}`,
    PUBLISH_HOST: vars.HOST || '127.0.0.1',
    FORKLIFT_ENV_FILE: join(root, '.data/compose', `${app}.env`),
  })
  return out
}

/** dotenv text Compose reads back verbatim: single quotes keep `$`, `#` and spaces literal. */
export function toEnvFile(vars) {
  return Object.entries(vars).map(([k, v]) => {
    const s = String(v)
    if (/^[\w./:@,+-]*$/.test(s)) return `${k}=${s}`
    if (s.includes("'") || s.includes('\n')) throw new Error(`${k}: a value with a quote or newline can't be passed to compose`)
    return `${k}='${s}'`
  }).join('\n') + '\n'
}

if (import.meta.main) {
  const [app, ...rest] = process.argv.slice(2)
  // `pnpm compose:gym -- up` hands the `--` on (npm used to drop it); docker compose doesn't want it.
  const args = rest[0] === '--' ? rest.slice(1) : rest
  if (!apps[app]) {
    console.error(`usage: node scripts/compose.mjs <${Object.keys(apps).join('|')}> <docker compose args…>`)
    process.exit(1)
  }
  ensureWorktreeEnv(repoRoot)
  const env = composeEnv(app, loadLayers({ root: repoRoot, shell: {} }).vars)
  mkdirSync(join(repoRoot, '.data/compose'), { recursive: true })
  writeFileSync(env.FORKLIFT_ENV_FILE, toEnvFile(env), { mode: 0o600 })
  const dir = join(repoRoot, 'apps', app)
  console.error(`compose: project ${env.COMPOSE_PROJECT_NAME}, env ${env.FORKLIFT_ENV_FILE}`)
  const r = spawnSync('docker', [
    'compose', '--project-directory', dir, '-f', join(dir, 'docker-compose.yml'),
    '-p', env.COMPOSE_PROJECT_NAME, '--env-file', env.FORKLIFT_ENV_FILE, ...args,
  ], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
