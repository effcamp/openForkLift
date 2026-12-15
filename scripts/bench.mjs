#!/usr/bin/env node
// Developer-loop benchmark (docs/perf/README.md): times type checks, lint, format checks, builds,
// tests and image builds, measures the web bundle, the APK and the images, and reads the last
// Release run's job times from GitHub. Each phase of the tooling work reruns it, so the numbers
// before and after a change come from the same commands on the same machine.
//
//   node scripts/bench.mjs --label baseline              # everything, results in docs/perf/
//   node scripts/bench.mjs --label x --only typecheck,lint --runs 5
//   node scripts/bench.mjs --label x --skip apk,docker   # the slow, heavy groups
//
// Groups: typecheck, lint, build, test, apk, docker, ci. `lint` times whatever the root package.json
// offers as `lint` and `format:check`, and says "not set up" when there is none.
// Timings are wall clock, so close other heavy work first; each result keeps the load average it
// started with, to spot a noisy run.
import { spawnSync, execSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import { join, dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}
// --root measures another checkout (say, a worktree on an older commit) with this script; results
// still go to this checkout's docs/perf/ unless --out says otherwise.
const here = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(opt('root', here))
const front = join(root, 'src/apps/client')
const label = opt('label')
if (!label || !/^[a-z0-9][a-z0-9._-]*$/.test(label)) {
  console.error('Give a --label: lower-case letters, digits, dots, dashes (it names the results and the bench images).')
  process.exit(2)
}
const runsOverride = opt('runs') ? Number(opt('runs')) : undefined
const only = opt('only')?.split(',')
const skip = opt('skip')?.split(',') ?? []
// Wait (up to --settle-max seconds, default 600) for the 1-minute load average to drop below
// --settle (default: half the CPUs) before each task, so other work on the machine skews less.
const settle = Number(opt('settle', os.cpus().length / 2))
const settleMax = Number(opt('settle-max', 600))
const want = group => (!only || only.includes(group)) && !skip.includes(group)
const outDir = opt('out') ? resolve(opt('out')) : join(here, 'docs/perf')

const rootScripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}
const androidHome = process.env.ANDROID_HOME ?? '/opt/android-sdk'

// name, group, cwd, command; runs (default 3) and warmup (default 1) are per task. `before` runs
// untimed ahead of every timed run (e.g. a clean); `skipIf` returns a reason not to run.
const tasks = [
  { group: 'typecheck', name: 'typecheck client', cwd: 'src/apps/client', cmd: 'pnpm run typecheck' },
  { group: 'typecheck', name: 'typecheck food', cwd: 'src/packages/food', cmd: 'pnpm run typecheck' },
  { group: 'typecheck', name: 'typecheck db', cwd: 'src/packages/db', cmd: 'pnpm run typecheck' },
  { group: 'typecheck', name: 'typecheck core', cwd: 'src/packages/core', cmd: 'pnpm run typecheck' },
  { group: 'typecheck', name: 'typecheck all (root)', cwd: '.', cmd: 'pnpm run typecheck', skipIf: () => !rootScripts.typecheck && 'no root typecheck script' },

  { group: 'lint', name: 'lint (root)', cwd: '.', cmd: 'pnpm run lint', skipIf: () => !rootScripts.lint && 'not set up' },
  { group: 'lint', name: 'format check (root)', cwd: '.', cmd: 'pnpm run format:check', skipIf: () => !rootScripts['format:check'] && 'not set up' },

  { group: 'build', name: 'web build (vite)', cwd: 'src/apps/client', cmd: 'pnpm run build', before: () => rmSync(join(front, 'dist'), { recursive: true, force: true }) },

  { group: 'test', name: 'test client (full vitest)', cwd: 'src/apps/client', cmd: 'pnpm exec vitest run', runs: 2, warmup: 0 },
  // The inner loop: one test file. (`vitest related` on a lib file pulls in most of the suite, since
  // nearly every screen imports lib/api.ts, so it measures about what the full run does.)
  { group: 'test', name: 'test core', cwd: 'src/packages/core', cmd: 'pnpm run test' },
  { group: 'test', name: 'test core, one file (backoff.test.js)', cwd: 'src/packages/core', cmd: 'pnpm exec vitest run test/backoff.test.js' },
  { group: 'test', name: 'test api (node:test + Postgres)', cwd: 'src/services/api', cmd: 'pnpm test', runs: 2, warmup: 0 },
  { group: 'test', name: 'test mcp', cwd: 'src/services/mcp', cmd: 'pnpm test', runs: 2, warmup: 0 },
  { group: 'test', name: 'test food', cwd: 'src/packages/food', cmd: 'pnpm test', runs: 2, warmup: 0 },
  { group: 'test', name: 'test scripts', cwd: '.', cmd: 'pnpm run test:scripts', runs: 2, warmup: 0 },

  // The release APK path without signing (scripts/release-apk.sh): phone web build, cap sync, then
  // Gradle from clean without a daemon, as CI runs it. Gradle's own caches stay warm.
  {
    group: 'apk', name: 'APK: build:mobile + assembleSideloadRelease (clean, no daemon)', cwd: 'src/apps/client', runs: 1, warmup: 0,
    // cap sync rewrites capacitor.settings.gradle with local .pnpm paths: put it back afterwards,
    // pass or fail, unless it already had changes of someone's before the run.
    cmd: 'f=../android/capacitor.settings.gradle; clean=; git diff --quiet -- "$f" && clean=1; ' +
      'pnpm run build:mobile && (cd ../android && ./gradlew --no-daemon -q clean assembleSideloadRelease); s=$?; ' +
      '[ -n "$clean" ] && git checkout -q -- "$f"; exit $s',
    env: { ANDROID_HOME: androidHome },
    skipIf: () => !existsSync(androidHome) && `no Android SDK at ${androidHome}`
  },

  ...[
    { image: 'gym-api', file: 'deploy/docker/api.Dockerfile' },
    { image: 'gym-web', file: 'deploy/docker/web.Dockerfile' },
    { image: 'gym-mcp', file: 'deploy/docker/mcp.Dockerfile' }
  ].map(({ image, file }) => ({
    group: 'docker', name: `image ${image} (no cache)`, cwd: '.', runs: 1, warmup: 0, image,
    cmd: `docker buildx build --no-cache --load --quiet -f ${file} -t forklift-bench/${image}:${label} .`
  }))
]

const median = xs => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d

function run(cmd, cwd, env) {
  const t0 = performance.now()
  const r = spawnSync('bash', ['-c', cmd], { cwd: join(root, cwd), env: { ...process.env, ...env, FORCE_COLOR: '0', CI: '1' }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { seconds: (performance.now() - t0) / 1000, ok: r.status === 0, tail: `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-15).join('\n') }
}

// Sizes of what a build step just made, measured right after it: the APK step rebuilds dist/ for
// the phone, so the web bundle has to be read before that.
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
}
function webSizes() {
  const files = walk(join(front, 'dist'))
  const of = exts => files.filter(f => exts.includes(extname(f)))
  const sum = (fs, fn = f => statSync(f).size) => fs.reduce((a, f) => a + fn(f), 0)
  const js = of(['.js', '.mjs'])
  const kb = b => round(b / 1024, 1)
  const largest = js.map(f => ({ file: f.slice(front.length + 1), kb: kb(statSync(f).size) })).sort((a, b) => b.kb - a.kb).slice(0, 5)
  return {
    totalKB: kb(sum(files)),
    files: files.length,
    jsKB: kb(sum(js)),
    jsGzipKB: kb(sum(js, f => gzipSync(readFileSync(f), { level: 9 }).length)),
    jsBrotliKB: kb(sum(js, f => brotliCompressSync(readFileSync(f)).length)),
    jsFiles: js.length,
    cssKB: kb(sum(of(['.css']))),
    cssGzipKB: kb(sum(of(['.css']), f => gzipSync(readFileSync(f), { level: 9 }).length)),
    largestJs: largest
  }
}
function apkSize() {
  const apkDir = join(root, 'src/apps/android/app/build/outputs/apk/sideload/release')
  const apk = existsSync(apkDir) && readdirSync(apkDir).find(f => f.endsWith('.apk'))
  return apk ? round(statSync(join(apkDir, apk)).size / 1e6, 2) : undefined
}

const results = []
const sizes = {}
for (const t of tasks.filter(t => want(t.group))) {
  const reason = t.skipIf?.()
  if (reason) {
    console.log(`- ${t.name}: skipped (${reason})`)
    results.push({ group: t.group, name: t.name, skipped: reason })
    continue
  }
  const runs = runsOverride ?? t.runs ?? 3
  const warmup = t.warmup ?? 1
  const waitUntil = Date.now() + settleMax * 1000
  while (os.loadavg()[0] >= settle && Date.now() < waitUntil) spawnSync('sleep', ['5'])
  const load = os.loadavg()[0]
  const times = []
  let failed
  for (let i = 0; i < warmup + runs; i++) {
    t.before?.()
    const r = run(t.cmd, t.cwd, t.env)
    if (!r.ok) { failed = r.tail; break }
    if (i >= warmup) times.push(r.seconds)
  }
  if (failed) {
    console.log(`✗ ${t.name}: failed\n${failed}`)
    results.push({ group: t.group, name: t.name, command: t.cmd, failed })
    continue
  }
  const entry = { group: t.group, name: t.name, command: t.cmd, cwd: t.cwd, runs: times.map(x => round(x)), median: round(median(times)), min: round(Math.min(...times)), max: round(Math.max(...times)), load1: round(load) }
  if (t.image) {
    try {
      const bytes = Number(execSync(`docker image inspect -f '{{.Size}}' forklift-bench/${t.image}:${label}`, { encoding: 'utf8' }).trim())
      entry.imageMB = round(bytes / 1e6, 1)
      execSync(`docker image rm forklift-bench/${t.image}:${label}`, { stdio: 'ignore' })
    } catch (e) {
      entry.sizeError = String(e.message).split('\n')[0]
    }
  }
  if (load >= settle) entry.noisy = true
  results.push(entry)
  if (t.group === 'build') sizes.web = webSizes()
  if (t.group === 'apk') sizes.apkMB = apkSize()
  console.log(`✓ ${t.name}: median ${entry.median}s (${entry.runs.join(', ')})`)
}

// The successful Release run of the measured commit, if there is one: wall time and each job's time.
let ci
if (want('ci')) {
  try {
    const head = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim()
    const runs = JSON.parse(execSync(`gh run list --workflow release.yml --status success --event workflow_dispatch -L 50 --json databaseId,headSha,createdAt,updatedAt`, { cwd: root, encoding: 'utf8' }))
    const run = runs.find(r => r.headSha === head)
    if (!run) ci = { error: `no successful Release run of ${head.slice(0, 9)} (run a test release on it to get CI times)` }
    else {
      const { jobs } = JSON.parse(execSync(`gh run view ${run.databaseId} --json jobs`, { cwd: root, encoding: 'utf8' }))
      const secs = (a, b) => Math.round((new Date(b) - new Date(a)) / 1000)
      ci = {
        runId: run.databaseId, sha: run.headSha.slice(0, 9), wallSeconds: secs(run.createdAt, run.updatedAt),
        jobs: jobs.map(j => ({ name: j.name, seconds: secs(j.startedAt, j.completedAt) }))
      }
    }
  } catch (e) {
    ci = { error: String(e.message).split('\n')[0] }
  }
}

const sh = cmd => { try { return execSync(cmd, { cwd: root, encoding: 'utf8' }).trim() } catch { return undefined } }
const report = {
  label,
  date: new Date().toISOString(),
  commit: sh('git rev-parse --short=9 HEAD'),
  machine: { cpus: os.cpus().length, memGB: round(os.totalmem() / 2 ** 30, 1) },
  versions: { node: process.version, pnpm: sh('pnpm -v'), tsc: sh('pnpm -C src/apps/client exec tsc -v'), docker: sh("docker version -f '{{.Server.Version}}'") },
  results, sizes, ci
}

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, `${label}.json`), JSON.stringify(report, null, 2) + '\n')

const md = [`# Benchmark: ${label}`, '', `${report.date.slice(0, 10)}, commit \`${report.commit}\`, ${report.machine.cpus} CPUs, ${report.machine.memGB} GB, Node ${process.version}, TypeScript ${report.versions.tsc?.replace('Version ', '')}.`, '', `Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to ${settleMax} s for it to fall below ${settle} first).`, '', '| Group | Task | Median | Min–max | Runs | Load |', '|---|---|---:|---:|---:|---:|']
for (const r of results) {
  if (r.skipped) md.push(`| ${r.group} | ${r.name} | n/a | ${r.skipped} | | |`)
  else if (r.failed) md.push(`| ${r.group} | ${r.name} | failed | | | |`)
  else md.push(`| ${r.group} | ${r.name}${r.imageMB ? ` → ${r.imageMB} MB` : ''} | ${r.median} | ${r.min}–${r.max} | ${r.runs.length} | ${r.load1}${r.noisy ? ' (noisy)' : ''} |`)
}
if (sizes.web) {
  const w = sizes.web
  md.push('', '## Web bundle (src/apps/client/dist)', '', `${w.files} files, ${w.totalKB} KB in all. JavaScript: ${w.jsFiles} files, ${w.jsKB} KB, ${w.jsGzipKB} KB gzip, ${w.jsBrotliKB} KB brotli. CSS: ${w.cssKB} KB, ${w.cssGzipKB} KB gzip.`, '', 'Largest JavaScript files:', '', ...w.largestJs.map(l => `- \`${l.file}\`: ${l.kb} KB`))
}
if (sizes.apkMB) md.push('', `APK (sideload release, unsigned): ${sizes.apkMB} MB.`)
if (ci?.jobs) {
  md.push('', `## Last Release run on GitHub ([${ci.runId}](https://github.com/effcamp/openForkLift/actions/runs/${ci.runId}), \`${ci.sha}\`)`, '', `Wall time ${ci.wallSeconds} s.`, '', '| Job | Seconds |', '|---|---:|', ...ci.jobs.map(j => `| ${j.name} | ${j.seconds} |`))
} else if (ci?.error) md.push('', `CI times not read: ${ci.error}`)
writeFileSync(join(outDir, `${label}.md`), md.join('\n') + '\n')
console.log(`\nWrote ${join(outDir, label)}.{json,md}`)
