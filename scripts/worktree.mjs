#!/usr/bin/env node
// Per-worktree dev environments: many agents work in this repo at once, each in its own git worktree
// (see CLAUDE.md). This gives every worktree its own block of ports and its own Docker Compose project
// name, written into that worktree's .env.local, so dev servers, compose stacks and e2e runs from
// different worktrees never collide.
//
//   node scripts/worktree.mjs new <name> <type>/<topic> [--install <dirs|all>]
//   node scripts/worktree.mjs env                    (re)write .env.local for the current worktree
//   node scripts/worktree.mjs list                   worktrees, their port blocks and running containers
//   node scripts/worktree.mjs rm <name> [--dry-run]  remove a finished worktree, wherever it is, with its
//                                                    containers, volumes, ports and branch; refuses when
//                                                    work could be lost or something still uses it
//                                                    (--force skips those checks: for a person to decide)
//
// No dependencies: plain Node (see .nvmrc).

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { closeSessionOf } from './phone-lock.mjs'
import { containerReasons, fileReasons, mergeCheck, processReasons, strayCommits } from './worktree-checks.mjs'

// ---- port layout --------------------------------------------------------------------------------
// Slot 0 is the main checkout and keeps every app's own defaults. Worktree slot n (1..99) owns
// 20000 + 100n .. 20000 + 100n + 99. Offsets are fixed, so a port tells you its worktree and service.
export const PORT_BASE = 20000
export const SLOT_SIZE = 100
export const MAX_SLOT = 99
export const PORTS = {
  WEB_PORT: 0, //            gym web (nginx) published by deploy/docker-compose.yml
  GYM_API__PORT: 2, //       gym api run natively (root scripts pass it to the api as PORT)
  GYM_MCP_PORT: 3, //        gym mcp when run directly
  GYM_WEB__PORT: 10, //      client dev server (vite)
  E2E_PORT: 20, //           app under test in e2e/ (Playwright and the browse recorder)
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
    // SCOPE__NAME reaches that service as NAME (see docs/ENV.md); ORIGIN is derived from these
    // ports in .env, so it isn't written here.
    ...Object.entries(p).map(([k, v]) => `${k}=${v}`),
    END,
  ]
  return lines.join('\n') + '\n'
}

// What .env.local holds besides the managed block.
export function ownEnvLines(text) {
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  const rest = start !== -1 && end > start ? text.slice(0, start) + text.slice(end + END.length) : text
  return rest.trim()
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
    return { path: get('worktree'), branch: get('branch')?.replace('refs/heads/', '') ?? null, locked: /^locked\b/m.test(rec) }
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
  if (r.error?.code === 'ENOENT') return []
  if (r.status !== 0) throw new Error(`docker could not list the ${kind}s: ${(r.stderr || r.error?.message || '').trim()}`)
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
  client: 'src/apps/client',
  api: 'src/services/api',
  mcp: 'src/services/mcp',
  core: 'src/packages/core',
  db: 'src/packages/db',
  food: 'src/packages/food',
  e2e: 'e2e',
  'test-postgres': 'src/packages/test-postgres',
}

// Folders a project type-checks against without depending on them: the app's tRPC client and the MCP
// server take their types from the API's source. The MCP server's tests run
// the API itself, food included, against a Postgres of their own.
const TYPES_FROM = {
  client: ['src/services/api'],
  mcp: ['src/services/api', 'src/packages/food'],
}

/** `pnpm install` arguments for `--install all` or `--install client,food`. */
export function installArgs(list) {
  const base = ['install', '--frozen-lockfile', '--prefer-offline']
  if (list === 'all') return base
  const keys = list.split(',').filter(Boolean)
  if (!keys.length) throw new Error(`--install: one or more of ${Object.keys(INSTALLABLE).join(', ')}, or all`)
  for (const key of keys) {
    if (!INSTALLABLE[key]) throw new Error(`--install: unknown ${key}; one of ${Object.keys(INSTALLABLE).join(', ')}, all`)
  }
  // `./dir...` selects a workspace project by folder, and the projects it depends on.
  const dirs = new Set(keys.flatMap((key) => [INSTALLABLE[key], ...(TYPES_FROM[key] ?? [])]))
  return [...base, ...[...dirs].flatMap((dir) => ['--filter', `./${dir}...`])]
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
  // The repository has no exercise media any more, so a full checkout is small; an old --no-media
  // flag is accepted and does nothing.
  run('git', ['-C', root, 'worktree', 'add', dir, '-b', branch, 'origin/main'])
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
    console.log(`${name ?? '(main)'}\t${wt.branch ?? '(detached)'}\t${ports}`)
    if (!name) continue
    try {
      for (const [, , n, st] of composeObjects('container', `forklift-${name}`)) console.log(`    ${n}\t${st}`)
    } catch (e) {
      console.log(`    ${e.message}`)
    }
  }
}

/** The worktree called `name`, wherever its folder is, or null when git knows none. */
function findWorktree(name, root) {
  const found = worktrees().filter((w) => resolve(w.path) !== root && basename(w.path) === name)
  if (found.length > 1) throw new Error(`several worktrees are called ${name}, and share its ports and containers; remove one with git:\n${found.map((w) => `  ${w.path}`).join('\n')}`)
  const wt = found[0]
  if (!wt) {
    const dir = join(root, '.claude/worktrees', name)
    if (existsSync(dir)) throw new Error(`${dir} exists, but git doesn't know it as a worktree; look at what is in it. Nothing was removed.`)
    return null
  }
  if (wt.locked) throw new Error(`${wt.path} is locked (\`git worktree list --verbose\` shows why). Nothing was removed.`)
  if (!existsSync(wt.path)) throw new Error(`the folder ${wt.path} is gone. If it won't come back, \`git worktree prune\` makes git forget it; then run this again for its containers and ports. Nothing was removed.`)
  return wt
}

const bullets = (reasons) => reasons.map((r) => `  - ${r}`).join('\n')

/** Lets git remove the folder, then deletes the branch if it still ends at the commit that was merged. */
function removeFolder(wt, root, { merged, force }) {
  const tip = () => git(['-C', root, 'rev-parse', `refs/heads/${wt.branch}`])
  if (!force && (git(['-C', wt.path, 'rev-parse', 'HEAD']) !== merged || tip() !== merged)) throw new Error(`kept ${wt.path}: it got a new commit during the checks. Nothing was removed.`)
  const r = spawnSync('git', ['-C', root, 'worktree', 'remove', ...(force ? ['--force'] : []), wt.path], { stdio: 'inherit' })
  if (r.status !== 0 && worktrees().some((w) => w.path === wt.path)) throw new Error(`git would not remove ${wt.path} (see above). Its branch, volumes and ports are still there.`)
  if (existsSync(wt.path)) throw new Error(`git let go of ${wt.path}, but could not delete all of its files (see above). Look at what is left and delete it by hand, then run this again for its containers, volumes and ports, which are still there, as is ${wt.branch ? `its branch ${wt.branch}` : 'every branch'}.`)
  console.log(`removed ${wt.path}`)
  if (!wt.branch) return
  if (merged && tip() === merged) run('git', ['-C', root, 'branch', '-D', wt.branch])
  else console.log(`kept branch ${wt.branch}: ${merged ? 'it has a newer commit' : 'its work is not known to be merged'}`)
}

/** Containers, volumes and networks are found by compose project label, so changed compose files don't matter. */
function removeObjects(project, kinds) {
  for (const kind of kinds) {
    const ids = composeObjects(kind, project).map(([id]) => id)
    if (!ids.length) continue
    run('docker', kind === 'container' ? ['rm', '-f', ...ids] : [kind, 'rm', ...ids], { stdio: 'ignore' })
    console.log(`removed ${ids.length} ${kind}(s) of ${project}`)
  }
}

/** Without a worktree of that name, `rm` clears what one left behind; a mistyped name must not pass for that. */
function checkLeftovers(name, project) {
  if (validName(name) && (readRegistry()[name] || ['container', 'volume', 'network'].some((kind) => composeObjects(kind, project).length))) return
  throw new Error(`nothing is called ${name}; \`worktree.mjs list\` shows the worktrees`)
}

async function cmdRm(args) {
  const { _: [name, ...more], force, 'dry-run': dryRun, ...unknown } = args
  if (!name || more.length || Object.keys(unknown).length) throw new Error('usage: worktree.mjs rm <name> [--dry-run] [--force]')
  const root = mainRoot()
  const project = `forklift-${name}`
  // Other tools name folders in ways this script would not; git knowing the worktree is enough.
  const wt = findWorktree(name, root)
  if (!wt) checkLeftovers(name, project)

  // Every check comes before the first removal: volumes and ignored files can't be brought back.
  const { reasons: unmerged, merged } = wt ? mergeCheck(wt, root) : { reasons: [] }
  const reasons = [...unmerged, ...containerReasons(wt?.path, (p) => ownsProject(project, p))]
  if (wt) reasons.push(...processReasons(wt.path), ...fileReasons(wt.path, ownEnvLines))
  const what = wt ? wt.path : `what is left of ${name}, which has no folder`
  if (reasons.length && !force) throw new Error(`kept ${what}:\n${bullets(reasons)}\nNothing was removed: not the folder, its branch, containers, volumes or ports.`)
  const stray = wt ? strayCommits(wt) : []
  if (stray.length) console.log(`note: these commits were made here and are on no branch; \`git branch <name> <commit>\` keeps one:\n${bullets(stray)}`)
  if (dryRun) return console.log(`would remove ${what}${reasons.length ? `, although:\n${bullets(reasons)}` : ''}`)

  if (wt) {
    await closeSessionOf(wt.path)
    // Only with --force can a container still run, and write into the folder while it goes.
    if (force) removeObjects(project, ['container'])
    // The folder goes before the volumes, because git looks at it once more and may still refuse.
    removeFolder(wt, root, { merged, force })
  } else {
    console.log(`no worktree is called ${name}, so there is no folder to remove; clearing what one left`)
  }
  removeObjects(project, ['container', 'volume', 'network'])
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
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
    process.exit(cmd ? 1 : 0)
  }
  try {
    await commands[cmd](parseArgs(rest))
  } catch (e) {
    console.error(`worktree.mjs ${cmd}: ${e.message}`)
    process.exit(1)
  }
}
