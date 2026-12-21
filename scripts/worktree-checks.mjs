// What `worktree.mjs rm` looks at before it removes anything: is every bit of work in this worktree
// also somewhere else, and is nobody using it? Each check answers with reasons to leave the worktree
// alone, in words for the person or agent who asked. Whatever a check can't tell is a reason too.
//
// No dependencies: plain Node (see .nvmrc).

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

const BASE = 'main'

// Not trimmed: a status line can start with a space. No optional locks, since the worktree may be in use.
const git = (dir, ...args) =>
  execFileSync('git', ['--no-optional-locks', '-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] })

const some = (list, max = 5) => list.slice(0, max).join(', ') + (list.length > max ? ` and ${list.length - max} more` : '')

/** The branch's pull requests, as `gh` tells it. PRs are squash-merged, so git itself can't see a merge. */
function pullRequests(branch, root) {
  const r = spawnSync('gh', ['pr', 'list', '--head', branch, '--state', 'all', '--limit', '100', '--json', 'number,state,headRefOid,baseRefName'], { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`gh could not list the pull requests of ${branch}: ${(r.stderr || r.error?.message || '').trim()}`)
  return JSON.parse(r.stdout)
}

/** Why `head` may hold commits that `main` doesn't have. */
export function mergeReasons(prs, head) {
  const open = prs.filter((p) => p.state === 'OPEN')
  if (open.length) return [`PR #${open[0].number} is still open`]
  const merged = prs.filter((p) => p.state === 'MERGED' && p.baseRefName === BASE)
  if (merged.some((p) => p.headRefOid === head)) return []
  if (merged.length) return [`its last commit is not the one PR #${merged[0].number} merged, so it may hold commits that are nowhere else`]
  const other = prs[0]
  if (!other) return ['its branch has no pull request']
  return [other.state === 'MERGED' ? `PR #${other.number} was merged into ${other.baseRefName}, not ${BASE}` : `PR #${other.number} was closed without merging`]
}

/** `merged` is the commit that is safe in main, if it is: nothing newer may be deleted. */
export function mergeCheck(wt, root) {
  if (!wt.branch) return { reasons: ['it has no branch checked out (a detached HEAD, or a rebase under way), so its pull request is unknown'] }
  try {
    const prs = pullRequests(wt.branch, root)
    const head = git(wt.path, 'rev-parse', 'HEAD').trim()
    const reasons = mergeReasons(prs, head)
    return { reasons, merged: reasons.length ? undefined : head }
  } catch (e) {
    return { reasons: [e.message] }
  }
}

/** Commits only this worktree's own log still knows: made on a detached HEAD, or on a branch deleted since. */
export function strayCommits(wt) {
  try {
    const onBranch = new Set(wt.branch ? git(wt.path, 'log', '-g', '--format=%H', `refs/heads/${wt.branch}`).split('\n') : [])
    const made = git(wt.path, 'log', '-g', '--format=%H%x09%gs', 'HEAD').split('\n').map((l) => l.split('\t')).filter(([id, how]) => how?.startsWith('commit') && !onBranch.has(id)).map(([id]) => id)
    return made.length ? git(wt.path, 'log', '--no-walk', '--format=%h %s', ...new Set(made), '--not', '--all').split('\n').filter(Boolean) : []
  } catch {
    return [] // only a note, and a log may be missing
  }
}

// Ignored files that a build, a test or a dev server makes again. Anything else that git ignores is
// something a person or an agent put there (notes, a deployment's .env, a nested worktree).
const REMADE = [
  /(^|\/)(node_modules|dist|coverage|__pycache__|\.kotlin)\/$/,
  /\.(tsbuildinfo|pyc|log)$/,
  /(^|\/)\.DS_Store$/,
  /^\.data\/$/, //                 this checkout's dev data, thrown away like its Docker volumes
  /^deploy\/data\/$/,
  /^e2e\/\.artifacts\/$/,
  /^\.playwright-cli\/$/,
  /^src\/apps\/client\/pdf-samples\/$/,
  /^src\/apps\/android\/(\.gradle|build|app\/build|capacitor-cordova-android-plugins)\/$/,
  /^src\/apps\/android\/app\/src\/main\/(assets\/|assets\/public\/|assets\/capacitor\.(config|plugins)\.json|res\/xml\/config\.xml)$/,
]
export const isRemade = (path) => REMADE.some((re) => re.test(path))

/** `ownEnv(text)`: what .env.local holds besides the block worktree.mjs writes. */
export function fileReasons(dir, ownEnv) {
  try {
    const status = spawnSync('git', ['--no-optional-locks', '-C', dir, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=normal', '--ignored=traditional', '--ignore-submodules=none'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    // A folder it may not read is only a warning to git, and missing from the list.
    if (status.status !== 0 || status.stderr) throw new Error((status.stderr || status.error?.message || 'git status failed').trim())
    const records = status.stdout.split('\0').filter(Boolean)
    const paths = (test) => records.filter((r) => test(r.slice(0, 2))).map((r) => r.slice(3))
    const reasons = []
    const changed = paths((code) => code !== '!!')
    if (changed.length) reasons.push(`it has uncommitted or untracked files: ${some(changed)}`)
    // Files git was told not to look at (assume-unchanged, skip-worktree) don't show in the status.
    const hidden = git(dir, 'ls-files', '-v', '-z').split('\0').filter((l) => /^[a-zS]/.test(l)).map((l) => l.slice(2)).filter((f) => existsSync(join(dir, f)))
    if (hidden.length) reasons.push(`git was told to ignore changes to: ${some(hidden)}`)
    const ignored = paths((code) => code === '!!')
    const kept = ignored.filter((p) => p !== '.env.local' && !isRemade(p))
    if (kept.length) reasons.push(`it has ignored files that nothing makes again: ${some(kept)}`)
    if (ignored.includes('.env.local') && ownEnv(readFileSync(join(dir, '.env.local'), 'utf8'))) reasons.push('its .env.local has lines of its own below the managed block')
    return reasons
  } catch (e) {
    return [`its files could not be checked: ${e.message}`]
  }
}

const within = (path, dir) => path === dir || path.startsWith(dir + '/')
const link = (path) => {
  try { return readlinkSync(path) } catch { return '' } // another user's process, or one that just ended
}
const read = (path) => {
  try { return readFileSync(path, 'utf8') } catch { return '' }
}
const list = (path) => {
  try { return readdirSync(path) } catch { return [] }
}

/** Processes that run in `dir`, have a file in it open, or were started with a path in it. */
export function processReasons(dir) {
  if (!existsSync('/proc/self/cwd')) return ['this system has no /proc, so it is unknown whether a process uses it']
  const real = realpathSync(dir)
  // The shell that started this command may well name the folder; that is no use of it.
  const callers = new Set()
  for (let pid = String(process.pid); pid && pid !== '0' && !callers.has(pid);) {
    callers.add(pid)
    pid = read(`/proc/${pid}/stat`).split(') ').at(-1).split(' ')[1]
  }
  const named = (arg) => [dir, real].some((d) => arg.split(d).slice(1).some((rest) => !/^[\w.-]/.test(rest)))
  const users = list('/proc').filter((f) => /^\d+$/.test(f)).filter((pid) => {
    const at = `/proc/${pid}`
    if (within(link(`${at}/cwd`), real) || within(link(`${at}/exe`), real)) return true
    if (!callers.has(pid) && read(`${at}/cmdline`).split('\0').some(named)) return true
    return list(`${at}/fd`).some((fd) => within(link(`${at}/fd/${fd}`), real))
  })
  if (!users.length) return []
  return [`processes are using it: ${some(users.map((pid) => `${pid} (${read(`/proc/${pid}/comm`).trim() || 'ended'})`))}; stop them first (an Android session: \`pnpm phone stop\` in its e2e/)`]
}

/** Running containers of its compose projects, or with one of its folders mounted. */
export function containerReasons(dir, ownsIt) {
  const r = spawnSync('docker', ['ps', '--no-trunc', '--format', '{{.Names}}\t{{.Label "com.docker.compose.project"}}\t{{.Mounts}}'], { encoding: 'utf8' })
  if (r.error?.code === 'ENOENT') return []
  if (r.status !== 0) return [`docker could not list the running containers: ${(r.stderr || r.error?.message || '').trim()}`]
  const running = r.stdout.split('\n').filter(Boolean).map((l) => l.split('\t'))
    .filter(([, project, mounts]) => ownsIt(project) || (dir && mounts.split(',').some((m) => within(m, dir))))
  return running.length ? [`containers are running: ${some(running.map(([name]) => name))}`] : []
}
