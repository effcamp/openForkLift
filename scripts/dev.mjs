#!/usr/bin/env node
// Runs the services for local development with the layered environment from scripts/env.mjs
// (.env, then .env.local on top). Used through the root package.json scripts:
//
//   pnpm dev                         every service below, output prefixed with its name
//   pnpm dev:gym-api                 one service
//   pnpm run env gym-api             print what that service would get (secrets hidden)
//   pnpm with-env nutrition -- pnpm db:seed
//                                    any command, with that service's environment, in its folder
//                                    (use `-` instead of a service for the repo root, unscoped)

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { forScope, loadLayers, looksSecret, repoRoot, scopeOf } from './env.mjs'
import { MARK } from './phone-lock.mjs'

const bin = (dir, name) => join(repoRoot, dir, 'node_modules', '.bin', name)

/** What each service runs, from which folder, and which of its variables are paths. */
export const services = {
  // The one Postgres for development (root docs/ARCHITECTURE.md): a container on POSTGRES_PORT, bound to
  // 127.0.0.1, trusting local connections, its data in a volume of this checkout's own. Stopping
  // `pnpm dev` stops it; the data stays for the next start.
  db: {
    dir: '.',
    paths: [],
    command: (env) => {
      const project = env.COMPOSE_PROJECT_NAME || 'forklift'
      const name = `${project}-dev-db`
      // The volume is named for the Postgres major: a new major starts on an empty one.
      const volume = `${project}-dev-pg19`
      // Labelled as the checkout's compose project, so `worktree.mjs rm` removes the data with it.
      // A run that was killed (not stopped) leaves its container behind, which would block this one.
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
      spawnSync('docker', ['volume', 'create', '--label', `com.docker.compose.project=${project}`, volume], { stdio: 'ignore' })
      // One that `pnpm phone` started ends with its session (phone-lock.mjs).
      const session = env[MARK] ? ['--label', `${MARK}=${env[MARK]}`] : []
      return ['docker', ['run', '--rm', '--name', name, '--label', `com.docker.compose.project=${project}`, ...session, '-p', `127.0.0.1:${env.POSTGRES_PORT}:5432`,
        '-e', 'POSTGRES_USER=forklift', '-e', 'POSTGRES_DB=forklift', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
        '-v', `${volume}:/var/lib/postgresql`, env.TEST_POSTGRES_IMAGE || 'postgres:19-alpine']]
    }
  },
  'gym-api': {
    dir: 'src/services/api',
    paths: ['DATA_DIR'],
    mkdirs: ['DATA_DIR'],
    // The nutrition handlers it serves are a bundle (src/packages/food/build.mjs, well
    // under a second), built at each start; restart it after changing them.
    command: () => {
      spawnSync(process.execPath, [join(repoRoot, 'src/packages/food/build.mjs')], { stdio: 'inherit' })
      return [process.execPath, ['--watch', 'server.ts']]
    }
  },
  'gym-web': {
    dir: 'src/apps/client',
    paths: [],
    command: (env) => [bin('src/apps/client', 'vite'), ['--port', env.PORT, '--strictPort', '--host', env.HOST]]
  },
  // Not a server of its own any more (the gym API serves its handlers): only for `pnpm with-env
  // nutrition -- …`, nutrition's scripts (migrate, seed, imports) with its environment.
  nutrition: {
    dir: 'src/packages/food',
    paths: [],
    command: null
  }
}

export function envFor(id, layers = loadLayers()) {
  const svc = services[id]
  return forScope(layers.vars, id === '-' ? null : scopeOf(id), { paths: svc?.paths ?? [] })
}

const colors = [36, 35, 33, 32, 34]
function pipe(stream, out, label, color) {
  let buf = ''
  stream.on('data', (chunk) => {
    buf += chunk
    const lines = buf.split('\n')
    buf = lines.pop()
    for (const l of lines) out.write(`\x1b[${color}m${label}\x1b[0m ${l}\n`)
  })
  stream.on('end', () => { if (buf) out.write(`\x1b[${color}m${label}\x1b[0m ${buf}\n`) })
}

function run(id, cmd, args, env, { cwd, label, color } = {}) {
  const child = spawn(cmd, args, { cwd, env, stdio: label ? ['ignore', 'pipe', 'pipe'] : 'inherit' })
  if (label) {
    pipe(child.stdout, process.stdout, label, color)
    pipe(child.stderr, process.stderr, label, color)
  }
  child.on('error', (e) => console.error(`${id}: ${e.message}`))
  return child
}

function checkInstalled(id) {
  const dir = join(repoRoot, services[id].dir)
  if (!existsSync(join(dir, 'node_modules'))) {
    console.error(`${id}: dependencies missing. Run: pnpm install (from the repo root)`)
    process.exit(1)
  }
}

function startServices(ids) {
  const layers = loadLayers()
  console.error(`env: ${layers.files.map((f) => relative(process.cwd(), f) || f).join(' < ')}`)
  const many = ids.length > 1
  const width = Math.max(...ids.map((i) => i.length))
  const children = ids.map((id, n) => {
    checkInstalled(id)
    const svc = services[id]
    const env = envFor(id, layers)
    for (const name of svc.mkdirs ?? []) if (env[name]) mkdirSync(env[name].replace(/^pglite:/, ''), { recursive: true })
    const [cmd, args] = svc.command(env)
    return run(id, cmd, args, env, {
      cwd: join(repoRoot, svc.dir),
      label: many ? `[${id.padEnd(width)}]` : null,
      color: colors[n % colors.length]
    })
  })
  // One service stopping stops the others, so `pnpm dev` never leaves half a stack running.
  let exiting = false
  const stopAll = (code) => {
    if (exiting) return
    exiting = true
    for (const c of children) if (c.exitCode === null) c.kill('SIGTERM')
    process.exitCode = code
  }
  for (const c of children) c.on('exit', (code, sig) => stopAll(code ?? (sig ? 1 : 0)))
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => stopAll(0))
}

function usage() {
  console.error(`usage: dev.mjs <service...|all>
       dev.mjs --print <service|->
       dev.mjs --exec <service|-> -- <command> [args...]
services: ${Object.keys(services).join(', ')}`)
  process.exit(2)
}

function known(id) {
  if (id !== '-' && !services[id]) { console.error(`unknown service: ${id}`); usage() }
  return id
}

const argv = process.argv.slice(2)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (argv[0] === '--print') {
    const id = known(argv[1] ?? usage())
    const { files } = loadLayers()
    // Only what the files set (and their scoped copies): the whole shell environment is noise.
    const fromFiles = envFor(id, loadLayers({ shell: {} }))
    const env = envFor(id)
    console.log(`# ${id}: ${files.map((f) => relative(repoRoot, f) || f).join(' < ')} < shell`)
    for (const k of Object.keys(fromFiles).sort()) {
      if (k.includes('__')) continue
      const v = env[k]
      console.log(`${k}=${looksSecret(k) && v ? '<set>' : v}`)
    }
  } else if (argv[0] === '--exec') {
    const id = known(argv[1] ?? usage())
    const sep = argv.indexOf('--')
    const cmd = argv.slice(sep + 1)
    if (sep < 0 || !cmd.length) usage()
    const cwd = id === '-' ? repoRoot : join(repoRoot, services[id].dir)
    const child = spawn(cmd[0], cmd.slice(1), { cwd, env: envFor(id), stdio: 'inherit', shell: process.platform === 'win32' })
    child.on('exit', (code, sig) => { process.exitCode = code ?? (sig ? 1 : 0) })
    child.on('error', (e) => { console.error(e.message); process.exitCode = 127 })
  } else {
    if (!argv.length) usage()
    const ids = argv.includes('all') ? Object.keys(services).filter((id) => services[id].command) : argv.map(known)
    const idle = ids.filter((id) => !services[id].command)
    if (idle.length) { console.error(`${idle.join(', ')}: not a server; use pnpm with-env ${idle[0]} -- <command>`); process.exit(2) }
    startServices(ids)
  }
}
