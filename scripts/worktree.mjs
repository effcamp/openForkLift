#!/usr/bin/env node
// Per-worktree dev environments: many agents work in this repo at once, each in its own git worktree
// (see CLAUDE.md). This gives every worktree its own block of ports and its own Docker Compose project
// name, written into that worktree's .env.local, so dev servers, compose stacks and e2e runs from
// different worktrees never collide.
//
//   node scripts/worktree.mjs new <name> <type>/<topic> [--no-media] [--install <dirs|all>]
//   node scripts/worktree.mjs env                    (re)write .env.local for the current worktree
//   node scripts/worktree.mjs list                   worktrees, their port blocks and running containers
//   node scripts/worktree.mjs rm <name> [--force]    stop its containers, remove it, free its ports
//
// No dependencies: plain Node (see .nvmrc).

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

// ---- port layout --------------------------------------------------------------------------------
// Slot 0 is the main checkout and keeps every app's own defaults. Worktree slot n (1..99) owns
// 20000 + 100n .. 20000 + 100n + 99. Offsets are fixed, so a port tells you its worktree and service.
export const PORT_BASE = 20000
export const SLOT_SIZE = 100
export const MAX_SLOT = 99
export const PORTS = {
  WEB_PORT: 0, //            gym web (nginx) published by apps/gym/docker-compose.yml
  APP_PORT: 1, //            nutrition app published by apps/nutrition/docker-compose.yml
  GYM_API__PORT: 2, //       gym api run natively (root scripts pass it to the api as PORT)
  GYM_MCP_PORT: 3, //        gym mcp when run directly
  GYM_WEB__PORT: 10, //      gym frontend dev server (vite)
  NUTRITION__PORT: 11, //    nutrition dev server (next dev)
  E2E_PORT: 20, //           app under test in e2e/ (Playwright and the browse recorder)
  MOCK_OFF_PORT: 21, //      nutrition e2e stand-in for Open Food Facts
  MOCK_OPENGYM_PORT: 22, //  nutrition e2e stand-in for openGym
  NUTRITION_E2E_PORT: 23, // apps/nutrition's own Playwright app server
  POSTGRES_PORT: 30, //      a Postgres published to the host, if a stack needs one
}

export function portsFor(slot) {
  const base = PORT_BASE + slot * SLOT_SIZE
  return Object.fromEntries(Object.entries(PORTS).map(([k, off]) => [k, base + off]))
}

export const BEGIN = '# >>> worktree env (managed by scripts/worktree.mjs, rewritten by `env`; edit below the block)'
export const END = '# <<< worktree env'

export function envBlock(name, slot) {
  const p = portsFor(slot)
  const lines = [
    BEGIN,
    `WORKTREE_NAME=${name}`,
    `WORKTREE_SLOT=${slot}`,
    `COMPOSE_PROJECT_NAME=forklift-${name}`,
    // SCOPE__NAME reaches that service as NAME (see docs/ENV.md); ORIGIN and APP_URL are derived
    // from these ports in .env, so they aren't written here.
    ...Object.entries(p).map(([k, v]) => `${k}=${v}`),
    END,
  ]
  return lines.join('\n') + '\n'
}

// Put the managed block at the top of .env.local and keep everything else the user wrote. Later lines
// win in Compose and dotenv-style loaders, so a value set below the block overrides it.
export function mergeEnvLocal(existing, block) {
  const text = existing ?? ''
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  let rest = text
  if (start !== -1 && end > start) rest = text.slice(0, start) + text.slice(end + END.length).replace(/^\n/, '')
  rest = rest.replace(/^\n+/, '')
  return block + (rest ? '\n' + rest : '')
}

// A worktree name becomes a directory, a compose project and part of container names.
export function validName(name) {
  return typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(name)
}

export function allocateSlot(slots, name) {
  if (slots[name]) return slots[name]
  const used = new Set(Object.values(slots))
  for (let s = 1; s <= MAX_SLOT; s++) if (!used.has(s)) return s
  throw new Error(`all ${MAX_SLOT} port slots are taken; free some with \`worktree.mjs rm\``)
}

// ---- git helpers --------------------------------------------------------------------------------
const git = (args, opts = {}) => (execFileSync('git', args, { encoding: 'utf8', ...opts }) ?? '').trim()

function mainRoot() {
  // The common .git dir is shared by all worktrees; its parent is the main checkout.
  return resolve(git(['rev-parse', '--path-format=absolute', '--git-common-dir']), '..')
}

// The slot registry lives in the shared .git dir: every worktree sees it, git never tracks it.
function registryPath() {
  return join(git(['rev-parse', '--path-format=absolute', '--git-common-dir']), 'forklift-worktrees.json')
}

function readRegistry() {
  const file = registryPath()
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

function withRegistry(fn) {
  const file = registryPath()
  const lock = file + '.lock'
  // mkdir is atomic: agents creating worktrees at the same moment take turns.
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (i > 100) throw new Error(`registry locked; if no other worktree command is running, remove ${lock}`)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
  try {
    const slots = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
    const out = fn(slots)
    writeFileSync(file + '.tmp', JSON.stringify(slots, null, 2) + '\n')
    renameSync(file + '.tmp', file)
    return out
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

function writeEnv(dir, name) {
  const slot = withRegistry((slots) => (slots[name] = allocateSlot(slots, name)))
  const file = join(dir, '.env.local')
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : null
  writeFileSync(file, mergeEnvLocal(existing, envBlock(name, slot)))
  return slot
}

function worktrees() {
  const out = git(['worktree', 'list', '--porcelain'])
  return out.split('\n\n').filter(Boolean).map((rec) => {
    const get = (k) => rec.split('\n').find((l) => l.startsWith(k + ' '))?.slice(k.length + 1)
    return { path: get('worktree'), branch: get('branch')?.replace('refs/heads/', '') ?? '(detached)' }
  })
}

// scripts/compose.mjs runs each app as its own project, `<base>_<app>` (e.g. forklift-x_gym), so the
// two stacks don't treat each other's services as orphans. `_` can't occur in a worktree name, so
// `forklift-a_` never matches the projects of a worktree called `a-gym`.
export const ownsProject = (base, project) => project === base || project.startsWith(base + '_')

// Docker objects (containers, volumes, networks) whose compose project belongs to `base`.
function composeObjects(kind, base) {
  const list = { container: ['ps', '-a'], volume: ['volume', 'ls'], network: ['network', 'ls'] }[kind]
  const fmt = kind === 'container' ? '{{.ID}}\t{{.Label "com.docker.compose.project"}}\t{{.Names}}\t{{.Status}}' : '{{.Name}}\t{{.Label "com.docker.compose.project"}}'
  const r = spawnSync('docker', [...list, '--filter', 'label=com.docker.compose.project', '--format', fmt], { encoding: 'utf8' })
  if (r.status !== 0) return []
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => l.split('\t')).filter(([, p]) => ownsProject(base, p))
}

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`)
}

// Workspace projects `--install` can pick (pnpm-workspace.yaml). Every worktree links its packages
// from pnpm's one content-addressed store, so after the first install a worktree's node_modules is
// mostly hard links: seconds, and next to no extra disk.
export const INSTALLABLE = {
  gym: 'apps/gym',
  'gym-api': 'apps/gym/api',
  'gym-frontend': 'apps/gym/frontend',
  'gym-mcp': 'apps/gym/mcp',
  nutrition: 'apps/nutrition',
  e2e: 'e2e',
  'test-postgres': 'packages/test-postgres',
}

/** `pnpm install` arguments for `--install all` or `--install gym-frontend,nutrition`. */
export function installArgs(list) {
  const base = ['install', '--frozen-lockfile', '--prefer-offline']
  if (list === 'all') return base
  const keys = list.split(',').filter(Boolean)
  if (!keys.length) throw new Error(`--install: one or more of ${Object.keys(INSTALLABLE).join(', ')}, or all`)
  for (const key of keys) {
    if (!INSTALLABLE[key]) throw new Error(`--install: unknown ${key}; one of ${Object.keys(INSTALLABLE).join(', ')}, all`)
  }
  // `./dir` selects a workspace project by folder; pnpm installs it and the projects it depends on.
  return [...base, ...keys.flatMap((key) => ['--filter', `./${INSTALLABLE[key]}`])]
}

// ---- commands -----------------------------------------------------------------------------------
function cmdNew(args) {
  const [name, branch] = args._
  if (!validName(name)) throw new Error('name: lowercase letters, digits and dashes, e.g. `env-files`')
  if (!/^(feat|fix|docs|chore|refactor|test|ci|perf|build|style)\/[a-z0-9][a-z0-9._/-]*$/.test(branch ?? ''))
    throw new Error('branch: <type>/<topic> with a Conventional Commit type, e.g. `chore/env-files`')
  const root = mainRoot()
  const dir = join(root, '.claude/worktrees', name)
  if (existsSync(dir)) throw new Error(`${dir} already exists`)

  git(['-C', root, 'fetch', 'origin', 'main'], { stdio: 'inherit' })
  if (args['no-media']) {
    // Sparse checkout without the 216 MB exercise media. The gym frontend's dev server falls back
    // to MEDIA_TARGET for media (see apps/gym/frontend/vite.config.js).
    run('git', ['-C', root, 'worktree', 'add', '--no-checkout', dir, '-b', branch, 'origin/main'])
    run('git', ['-C', dir, 'sparse-checkout', 'set', '--no-cone', '/*', '!/apps/gym/catalogue/media/'])
    run('git', ['-C', dir, 'checkout'])
  } else {
    run('git', ['-C', root, 'worktree', 'add', dir, '-b', branch, 'origin/main'])
  }
  const slot = writeEnv(dir, name)
  console.log(`\n${name}: slot ${slot}, ports ${PORT_BASE + slot * SLOT_SIZE}-${PORT_BASE + slot * SLOT_SIZE + SLOT_SIZE - 1}, compose project forklift-${name}`)

  if (args.install) {
    const install = installArgs(args.install)
    console.log(`\npnpm ${install.join(' ')}`)
    run('pnpm', install, { cwd: dir })
  }
  console.log(`\ncd ${dir}`)
}

/**
 * Called by the dev, compose and e2e scripts before they read the env files: a worktree that has no
 * port block yet (one made with `git worktree add` or Claude Code's EnterWorktree) gets one, so it
 * never falls back to the main checkout's ports. Does nothing in the main checkout or outside git.
 */
export function ensureWorktreeEnv(dir) {
  let top, root
  try {
    top = resolve(git(['-C', dir, 'rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] }))
    root = resolve(git(['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { stdio: ['ignore', 'pipe', 'ignore'] }), '..')
  } catch { return null }
  if (top === root) return null
  const name = basename(top)
  if (!validName(name)) throw new Error(`worktree folder ${name} can't be named in a port block; rename it (lowercase, digits, dashes)`)
  // Rewrite the block when it is missing or out of date (a newer script added a port), and only then.
  const file = join(top, '.env.local')
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const known = readRegistry()[name]
  if (known && existing.includes(envBlock(name, known))) return known
  const slot = writeEnv(top, name)
  if (!existing.includes(BEGIN)) console.error(`worktree ${name}: gave it port slot ${slot} (ports ${PORT_BASE + slot * SLOT_SIZE}+) in ${file}`)
  return slot
}

function cmdEnv() {
  const dir = git(['rev-parse', '--show-toplevel'])
  if (resolve(dir) === mainRoot()) throw new Error('the main checkout keeps the default ports; run this inside a worktree')
  const name = basename(dir)
  if (!validName(name)) throw new Error(`worktree folder name ${name} is not a valid name`)
  const slot = writeEnv(dir, name)
  console.log(`${name}: slot ${slot}; wrote ${join(dir, '.env.local')}`)
}

function cmdList() {
  const file = registryPath()
  const slots = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const root = mainRoot()
  for (const wt of worktrees()) {
    const name = resolve(wt.path) === root ? null : basename(wt.path)
    const slot = name ? slots[name] : 0
    const ports = slot === undefined ? 'no slot (run `worktree.mjs env` inside it)' : slot === 0 ? 'default ports' : `ports ${PORT_BASE + slot * SLOT_SIZE}+`
    console.log(`${name ?? '(main)'}\t${wt.branch}\t${ports}`)
    if (name) for (const [, , n, st] of composeObjects('container', `forklift-${name}`)) console.log(`    ${n}\t${st}`)
  }
}

function cmdRm(args) {
  const [name] = args._
  if (!validName(name)) throw new Error('usage: worktree.mjs rm <name> [--force]')
  const root = mainRoot()
  const dir = join(root, '.claude/worktrees', name)
  const wt = worktrees().find((w) => resolve(w.path) === dir)

  // Containers and volumes first: they are found by compose project label, so this works even if
  // the compose files have changed since they were started.
  const project = `forklift-${name}`
  const ids = (kind) => composeObjects(kind, project).map(([id]) => id)
  const containers = ids('container')
  if (containers.length) run('docker', ['rm', '-f', ...containers], { stdio: 'ignore' })
  const volumes = ids('volume')
  if (volumes.length) run('docker', ['volume', 'rm', ...volumes], { stdio: 'ignore' })
  const networks = ids('network')
  if (networks.length) run('docker', ['network', 'rm', ...networks], { stdio: 'ignore' })
  console.log(`removed ${containers.length} container(s), ${volumes.length} volume(s), ${networks.length} network(s) of ${project}`)

  if (wt) {
    run('git', ['-C', root, 'worktree', 'remove', ...(args.force ? ['--force'] : []), dir])
    // PRs are squash-merged, so `git branch -d` can't see the merge. Delete the branch only when
    // GitHub says its PR is merged; otherwise keep it.
    const pr = wt.branch === '(detached)' ? null : spawnSync('gh', ['pr', 'view', wt.branch, '--json', 'state', '-q', '.state'], { cwd: root, encoding: 'utf8' })
    if (!pr) {
      // a detached worktree has no branch to delete
    } else if (pr.status === 0 && pr.stdout.trim() === 'MERGED') {
      run('git', ['-C', root, 'branch', '-D', wt.branch])
    } else {
      console.log(`kept branch ${wt.branch} (its PR is not merged, or gh could not tell)`)
    }
  }
  withRegistry((slots) => { delete slots[name] })
  console.log(`freed the port slot of ${name}`)
}

function parseArgs(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { args._.push(a); continue }
    const key = a.slice(2)
    if (key === 'install') args.install = argv[++i]
    else args[key] = true
  }
  return args
}

const commands = { new: cmdNew, env: cmdEnv, list: cmdList, rm: cmdRm }

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!commands[cmd]) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
    process.exit(cmd ? 1 : 0)
  }
  try {
    commands[cmd](parseArgs(rest))
  } catch (e) {
    console.error(`worktree.mjs ${cmd}: ${e.message}`)
    process.exit(1)
  }
}
