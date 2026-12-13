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
  GYM_API_PORT: 2, //        gym api when run directly (node server.js reads PORT)
  GYM_MCP_PORT: 3, //        gym mcp when run directly
  VITE_PORT: 10, //          gym frontend dev server (vite --port)
  NEXT_PORT: 11, //          nutrition dev server (next dev -p)
  E2E_PORT: 20, //           nutrition Playwright app server (playwright.config.ts reads E2E_PORT)
  MOCK_OFF_PORT: 21, //      nutrition e2e stand-in for Open Food Facts
  MOCK_OPENGYM_PORT: 22, //  nutrition e2e stand-in for openGym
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
    ...Object.entries(p).map(([k, v]) => `${k}=${v}`),
    // URLs that follow the published ports (gym's CSRF guard and nutrition's links check these).
    `ORIGIN=http://localhost:${p.WEB_PORT}`,
    `APP_URL=http://localhost:${p.APP_PORT}`,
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

function composeContainers(project) {
  const r = spawnSync('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.Names}}\t{{.Status}}'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean) : []
}

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`)
}

// Folders with their own lockfile. `npm ci` uses the shared ~/.npm cache, so after the first
// worktree an install is mostly copying from disk.
const INSTALLABLE = {
  gym: 'apps/gym',
  'gym-api': 'apps/gym/api',
  'gym-frontend': 'apps/gym/frontend',
  'gym-mcp': 'apps/gym/mcp',
  nutrition: 'apps/nutrition',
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

  const wanted = args.install === 'all' ? Object.keys(INSTALLABLE) : (args.install ?? '').split(',').filter(Boolean)
  for (const key of wanted) {
    if (!INSTALLABLE[key]) throw new Error(`--install: unknown ${key}; one of ${Object.keys(INSTALLABLE).join(', ')}, all`)
    console.log(`\nnpm ci in ${INSTALLABLE[key]}`)
    run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund'], { cwd: join(dir, INSTALLABLE[key]) })
  }
  console.log(`\ncd ${dir}`)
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
    if (name) for (const c of composeContainers(`forklift-${name}`)) console.log(`    ${c}`)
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
  const ids = (q) => spawnSync('docker', [...q, '-q', '--filter', `label=com.docker.compose.project=${project}`], { encoding: 'utf8' }).stdout?.trim().split('\n').filter(Boolean) ?? []
  const containers = ids(['ps', '-a'])
  if (containers.length) run('docker', ['rm', '-f', ...containers], { stdio: 'ignore' })
  const volumes = ids(['volume', 'ls'])
  if (volumes.length) run('docker', ['volume', 'rm', ...volumes], { stdio: 'ignore' })
  const networks = ids(['network', 'ls'])
  if (networks.length) run('docker', ['network', 'rm', ...networks], { stdio: 'ignore' })
  console.log(`removed ${containers.length} container(s), ${volumes.length} volume(s), ${networks.length} network(s) of ${project}`)

  if (wt) {
    run('git', ['-C', root, 'worktree', 'remove', ...(args.force ? ['--force'] : []), dir])
    // PRs are squash-merged, so `git branch -d` can't see the merge. Delete the branch only when
    // GitHub says its PR is merged; otherwise keep it.
    const pr = spawnSync('gh', ['pr', 'view', wt.branch, '--json', 'state', '-q', '.state'], { cwd: root, encoding: 'utf8' })
    if (pr.status === 0 && pr.stdout.trim() === 'MERGED') {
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
