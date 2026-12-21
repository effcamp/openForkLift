// `worktree.mjs rm` on throwaway repositories, with stand-ins for gh and docker: never a real worktree,
// container or pull request.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeReasons, isRemade } from './worktree-checks.mjs'
import { envBlock, ownEnvLines } from './worktree.mjs'

const SCRIPT = join(import.meta.dirname, 'worktree.mjs')
const skip = process.platform !== 'linux' && 'needs /proc'

// Answers from files, and writes down what it was asked to do.
const GH = `#!/bin/sh
[ -f "$FAKE/gh-fails" ] && { echo offline >&2; exit 1; }
cat "$FAKE/prs.json"
`
const DOCKER = `#!/bin/sh
echo "$*" >> "$FAKE/docker.log"
[ -f "$FAKE/on-docker" ] && . "$FAKE/on-docker"
case "$*" in
  "ps --no-trunc"*) cat "$FAKE/running" ;;
  "ps -a"*) cat "$FAKE/containers" ;;
  "volume ls"*) cat "$FAKE/volumes" ;;
esac
`

function setup(t, { at = 't3/demo' } = {}) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-rm-')))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'repo')
  const fake = join(tmp, 'fake')
  const dir = join(tmp, at)
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
    PATH: `${fake}:${process.env.PATH}`, FAKE: fake, HOME: tmp, XDG_CACHE_HOME: join(tmp, 'cache'),
    GIT_CONFIG_NOSYSTEM: '1', FORKLIFT_PHONE_LOCK: `test-${tmp}`,
  }
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  mkdirSync(root)
  mkdirSync(fake)
  writeFileSync(join(fake, 'gh'), GH, { mode: 0o755 })
  writeFileSync(join(fake, 'docker'), DOCKER, { mode: 0o755 })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.env.local\n.data/\nnotes/\n')
  writeFileSync(join(root, 'a.txt'), 'a\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'first')
  git(root, 'worktree', 'add', '-q', dir, '-b', 'feat/demo')
  writeFileSync(join(dir, 'b.txt'), 'b\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'work')
  mkdirSync(join(dir, 'node_modules'))
  writeFileSync(join(dir, 'node_modules/x.js'), '')
  writeFileSync(join(dir, '.env.local'), envBlock('demo', 4))
  const registry = join(root, '.git/forklift-worktrees.json')
  writeFileSync(registry, '{"demo": 4, "other": 5}')

  const set = (file, text) => writeFileSync(join(fake, file), text)
  const pr = (more = {}) => ({ number: 7, state: 'MERGED', headRefOid: git(dir, 'rev-parse', 'HEAD'), baseRefName: 'main', ...more })
  const prs = (...list) => set('prs.json', JSON.stringify(list))
  prs(pr())
  set('running', '')
  set('containers', 'c1\tforklift-demo_gym\tdb\tExited\nc2\tforklift-demo-two_gym\tdb\tUp\n')
  set('volumes', 'v1\tforklift-demo_gym\nv2\tforklift\n')
  set('docker.log', '')

  const rm = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'rm', ...args], { cwd: root, env, encoding: 'utf8' })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  const removals = () => readFileSync(join(fake, 'docker.log'), 'utf8').split('\n').filter((l) => /\brm\b/.test(l))
  const slots = () => JSON.parse(readFileSync(registry, 'utf8'))
  const branches = () => git(root, 'branch', '--format=%(refname:short)').split('\n')
  const kept = (r, why) => {
    assert.equal(r.status, 1, r.out)
    assert.match(r.out, why)
    assert.match(r.out, /Nothing was removed/)
    assert.ok(existsSync(join(dir, 'b.txt')))
    assert.deepEqual(removals(), [])
    assert.equal(slots().demo, 4)
    assert.ok(branches().includes('feat/demo'))
  }
  return { tmp, root, dir, env, git, set, pr, prs, rm, removals, slots, branches, kept }
}

for (const at of ['t3/demo', 'repo/.claude/worktrees/demo']) {
  test(`removes a merged worktree in ${at}, and only what is its own`, { skip }, (t) => {
    const w = setup(t, { at })
    const r = w.rm('demo')
    assert.equal(r.status, 0, r.out)
    assert.ok(!existsSync(w.dir))
    assert.deepEqual(w.branches(), ['main'])
    assert.deepEqual(w.slots(), { other: 5 })
    assert.deepEqual(w.removals(), ['rm -f c1', 'volume rm v1'])
  })
}

test('keeps a worktree whose work may be nowhere else', { skip }, (t) => {
  const w = setup(t)
  const merged = w.pr()
  w.prs()
  w.kept(w.rm('demo'), /no pull request/)
  w.prs(w.pr({ state: 'CLOSED' }))
  w.kept(w.rm('demo'), /closed without merging/)
  w.prs(merged, w.pr({ number: 8, state: 'OPEN' }))
  w.kept(w.rm('demo'), /#8 is still open/)
  w.set('gh-fails', '')
  w.kept(w.rm('demo'), /offline/)
  rmSync(join(w.tmp, 'fake/gh-fails'))
  w.prs(merged)
  w.git(w.dir, 'commit', '-q', '--allow-empty', '-m', 'after the merge')
  w.kept(w.rm('demo'), /not the one PR #7 merged/)
  w.git(w.dir, 'reset', '-q', '--hard', merged.headRefOid)
  w.git(w.dir, 'checkout', '-q', '--detach')
  w.kept(w.rm('demo'), /detached/)
})

test('keeps a worktree with files that would be lost', { skip }, (t) => {
  const w = setup(t)
  writeFileSync(join(w.dir, 'new.txt'), '')
  w.git(w.root, 'config', 'status.showUntrackedFiles', 'no')
  w.kept(w.rm('demo'), /untracked files: new\.txt/)
  rmSync(join(w.dir, 'new.txt'))
  writeFileSync(join(w.dir, 'a.txt'), 'changed\n')
  w.kept(w.rm('demo'), /uncommitted or untracked files: a\.txt/)
  w.git(w.dir, 'update-index', '--assume-unchanged', 'a.txt')
  w.kept(w.rm('demo'), /told to ignore changes to: a\.txt/)
  w.git(w.dir, 'update-index', '--no-assume-unchanged', 'a.txt')
  w.git(w.dir, 'checkout', '-q', 'a.txt')
  mkdirSync(join(w.dir, 'notes'))
  writeFileSync(join(w.dir, 'notes/plan.md'), '')
  w.kept(w.rm('demo'), /ignored files that nothing makes again: notes\//)
  rmSync(join(w.dir, 'notes'), { recursive: true })
  appendFileSync(join(w.dir, '.env.local'), 'TOKEN=hush\n')
  const r = w.rm('demo')
  w.kept(r, /lines of its own/)
  assert.doesNotMatch(r.out, /hush/)
})

test('keeps a worktree that is in use or locked', { skip }, async (t) => {
  const w = setup(t)
  const child = spawn('sleep', ['60'], { cwd: join(w.dir, 'node_modules') })
  await new Promise((resolve) => { child.once('spawn', resolve) })
  w.kept(w.rm('demo'), /processes are using it: \d+ \(sleep\)/)
  child.kill()
  await new Promise((resolve) => { child.once('exit', resolve) })
  w.set('running', 'db\tforklift-demo_gym\tv1\n')
  w.kept(w.rm('demo'), /containers are running: db/)
  w.set('running', `probe\t\t/etc,${w.dir}/deploy\n`)
  w.kept(w.rm('demo'), /containers are running: probe/)
  w.set('running', 'db\tforklift-demo-two_gym\tv9\n')
  w.git(w.root, 'worktree', 'lock', w.dir)
  w.kept(w.rm('demo'), /locked/)
  w.kept(w.rm('demo', '--force'), /locked/)
})

test('a commit made while it checks is not deleted', { skip }, (t) => {
  const w = setup(t)
  w.set('on-docker', `rm "$FAKE/on-docker"; git -C '${w.dir}' -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m late\n`)
  w.kept(w.rm('demo'), /new commit during the checks/)
})

test('an unreadable folder counts as unknown, not as clean', { skip: skip || (process.getuid?.() === 0 && 'root reads everything') }, (t) => {
  const w = setup(t)
  const shut = join(w.dir, 'shut')
  mkdirSync(shut)
  writeFileSync(join(shut, 'x'), '')
  chmodSync(shut, 0)
  w.kept(w.rm('demo'), /could not be checked/)
  const r = w.rm('demo', '--force')
  chmodSync(shut, 0o700) // or the test could not clean up either
  assert.equal(r.status, 1)
  assert.match(r.out, /could not delete all of its files/)
  assert.equal(w.slots().demo, 4)
  assert.ok(w.branches().includes('feat/demo'))
  assert.ok(!w.removals().some((l) => l.startsWith('volume')))
})

test('docker failing halfway is an error, and keeps the slot that points at the volumes', { skip }, (t) => {
  const w = setup(t)
  w.set('on-docker', 'case "$*" in "volume ls"*) exit 1 ;; esac\n')
  const r = w.rm('demo')
  assert.equal(r.status, 1)
  assert.match(r.out, /docker could not list the volumes/)
  assert.equal(w.slots().demo, 4)
})

test('names the commits that are on no branch', { skip }, (t) => {
  const w = setup(t)
  w.git(w.dir, 'checkout', '-q', '--detach')
  w.git(w.dir, 'commit', '-q', '--allow-empty', '-m', 'on the side')
  w.git(w.dir, 'checkout', '-q', 'feat/demo')
  assert.match(w.rm('demo').out, /on no branch[^]*[0-9a-f]{7} on the side/)
})

test('removes a folder whose name another tool chose', { skip }, (t) => {
  const w = setup(t, { at: 't3/tool-cse_01Ab' })
  assert.equal(w.rm('tool-cse_01Ab').status, 0)
  assert.ok(!existsSync(w.dir))
})

test('--dry-run and mistyped arguments remove nothing', { skip }, (t) => {
  const w = setup(t)
  const r = w.rm('demo', '--dry-run')
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /would remove .*demo/)
  for (const args of [['demo', '--dryrun'], ['demo', 'other'], ['nothing-here']]) assert.equal(w.rm(...args).status, 1)
  assert.ok(existsSync(w.dir))
  assert.deepEqual(w.removals(), [])
})

test('--force removes the folder, but keeps a branch that is not merged', { skip }, (t) => {
  const w = setup(t)
  w.prs()
  writeFileSync(join(w.dir, 'new.txt'), '')
  const r = w.rm('demo', '--force')
  assert.equal(r.status, 0, r.out)
  assert.ok(!existsSync(w.dir))
  assert.match(r.out, /kept branch feat\/demo/)
  assert.ok(w.branches().includes('feat/demo'))
})

test('says so when there is no folder to remove', { skip }, (t) => {
  const w = setup(t)
  rmSync(w.dir, { recursive: true })
  assert.match(w.rm('demo').out, /folder .* is gone[^]*Nothing was removed/)
  w.git(w.root, 'worktree', 'prune')
  const r = w.rm('demo')
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /no folder to remove/)
  assert.deepEqual(w.slots(), { other: 5 })
  assert.ok(w.branches().includes('feat/demo'))
})

test('a merge into another branch than main does not count', () => {
  assert.match(mergeReasons([{ number: 3, state: 'MERGED', headRefOid: 'x', baseRefName: 'feat/base' }], 'x')[0], /merged into feat\/base/)
  assert.deepEqual(mergeReasons([{ number: 2, state: 'CLOSED', headRefOid: 'x' }, { number: 3, state: 'MERGED', headRefOid: 'x', baseRefName: 'main' }], 'x'), [])
})

test('which ignored files can go', () => {
  for (const ok of ['node_modules/', 'src/packages/food/dist/', '.data/', 'e2e/.artifacts/', 'src/apps/android/app/build/', 'src/apps/android/app/src/main/assets/']) assert.ok(isRemade(ok), ok)
  for (const no of ['.orchestrator/', '.claude/worktrees/', '.claude/settings.local.json', 'deploy/.env', 'src/apps/android/local.properties', 'src/data/', 'dist']) assert.ok(!isRemade(no), no)
  assert.equal(ownEnvLines(envBlock('demo', 2)), '')
  assert.equal(ownEnvLines(envBlock('demo', 2) + '\nSECRET=1\n'), 'SECRET=1')
})
