#!/usr/bin/env node
// Recorded browser sessions for checking a change by hand or by agent.
//
//   npm run browse -- start [path] [--label <name>] [--headed]
//                                   start this worktree's app if needed, open a phone-sized
//                                   browser, start video + trace, go to <path> (default /)
//   npm run pw -- <playwright-cli command>
//                                   drive the session: snapshot, click e12, fill e5 "80", …
//   npm run pw -- video-chapter "Add a set"
//                                   mark a step in the video
//   npm run browse -- stop          save video, trace, console, requests and a final
//                                   screenshot, close the browser, print the folder
//   npm run browse -- status        show the open session and the app's URL
//   npm run browse -- app           run the app in the foreground on this worktree's port
//
// Every worktree has its own port (see env.mjs) and its own Playwright CLI workspace (the
// `.playwright/` folder at the repo root), so parallel agents never share an app or a browser.
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { appCommand, appDir, artifactsDir, baseURL, repoRoot, session } from './env.mjs'

const require = createRequire(import.meta.url)
const cliPath = require.resolve('@playwright/cli/playwright-cli.js')
const sessionsDir = join(artifactsDir, 'sessions')
const cliOutDir = join(artifactsDir, 'cli')
const stateFile = join(sessionsDir, 'current.json')
const appPidFile = join(artifactsDir, 'app.pid')
const device = process.env.E2E_DEVICE || 'Pixel 7'

// Runs a Playwright CLI command against this worktree's session. The CLI reads its config
// from `.playwright/cli.config.json` in the working directory, so it always runs from the root.
function cli(args, { quiet = false } = {}) {
  const out = execFileSync(process.execPath, [cliPath, `-s=${session}`, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (!quiet) process.stdout.write(out)
  return out
}

async function appIsUp() {
  try {
    const res = await fetch(baseURL, { signal: AbortSignal.timeout(2000) })
    return res.ok
  } catch {
    return false
  }
}

async function ensureApp(logFile) {
  if (await appIsUp()) return false
  const log = openSync(logFile, 'a')
  const child = spawn(appCommand, { cwd: appDir, shell: true, detached: true, stdio: ['ignore', log, log] })
  child.unref()
  closeSync(log)
  writeFileSync(appPidFile, String(child.pid))
  for (let i = 0; i < 120; i++) {
    if (await appIsUp()) return true
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`The app did not answer on ${baseURL} within 2 minutes; see ${logFile}`)
}

function stopApp() {
  if (!existsSync(appPidFile)) return false
  const pid = Number(readFileSync(appPidFile, 'utf8'))
  rmSync(appPidFile)
  try {
    process.kill(-pid, 'SIGTERM') // the whole process group: npx and vite
    return true
  } catch {
    return false
  }
}

function readState() {
  return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
}

function show(path) {
  return relative(process.cwd(), path) || '.'
}

async function start(args) {
  if (readState()) {
    console.error('A session is already open. Run `npm run browse -- stop` first.')
    process.exit(1)
  }
  const labelAt = args.indexOf('--label')
  const label = labelAt >= 0 ? args.splice(labelAt, 2)[1] : ''
  const headedAt = args.indexOf('--headed')
  const headed = headedAt >= 0 && args.splice(headedAt, 1).length > 0
  const path = args[0] || '/'

  const name = [stamp(), label.replace(/[^\w.-]+/g, '-')].filter(Boolean).join('-')
  const dir = join(sessionsDir, name)
  mkdirSync(dir, { recursive: true })

  const startedApp = await ensureApp(join(dir, 'app.log'))
  cli(['open', `--device=${device}`, ...(headed ? ['--headed'] : [])], { quiet: true })
  cli(['video-start', join(dir, 'video.webm')], { quiet: true })
  cli(['video-show-actions'], { quiet: true })
  cli(['tracing-start'], { quiet: true })
  writeFileSync(stateFile, JSON.stringify({ dir, startedApp, startedAt: new Date().toISOString() }, null, 2))
  cli(['goto', new URL(path, baseURL).href])

  console.log(`
Recording session \`${session}\` to ${show(dir)}
App: ${baseURL}${startedApp ? ' (started by this session; stopped again on stop)' : ''}
Drive it with \`npm run pw -- <command>\` (snapshot, click <ref>, fill <ref> <text>, video-chapter <title>, …).
Finish with \`npm run browse -- stop\`.`)
}

async function stop() {
  const state = readState()
  if (!state) {
    console.error('No session is open.')
    process.exit(1)
  }
  const { dir } = state
  const run = (args) => {
    try {
      return cli(args, { quiet: true })
    } catch (err) {
      console.error(`playwright-cli ${args[0]} failed: ${err.message}`)
      return ''
    }
  }

  run(['screenshot', `--filename=${join(dir, 'final.png')}`])
  writeFileSync(join(dir, 'console.log'), run(['--raw', 'console', '--all']))
  writeFileSync(join(dir, 'requests.txt'), run(['--raw', 'requests', '--all']))

  // The CLI writes traces into its output folder; move this one next to the video so the
  // session folder holds everything. `npx playwright show-trace <folder>/trace` opens it.
  const traced = run(['tracing-stop'])
  const id = traced.match(/trace-(\d+)\.trace/)?.[1]
  const traces = join(cliOutDir, 'traces')
  if (id && existsSync(traces)) {
    const traceDir = join(dir, 'trace')
    mkdirSync(traceDir, { recursive: true })
    for (const file of readdirSync(traces)) {
      if (file.startsWith(`trace-${id}.`)) renameSync(join(traces, file), join(traceDir, file.replace(`trace-${id}`, 'trace')))
    }
    for (const sub of ['resources', 'screencast', 'screenshots']) {
      if (existsSync(join(traces, sub))) renameSync(join(traces, sub), join(traceDir, sub))
    }
  }

  run(['video-stop'])
  run(['close'])
  rmSync(stateFile)
  const stoppedApp = state.startedApp && stopApp()

  const errors = readFileSync(join(dir, 'console.log'), 'utf8').split('\n').filter((l) => l.startsWith('[ERROR]'))
  console.log(`Session saved to ${show(dir)}:`)
  for (const f of readdirSync(dir)) console.log(`  ${f}`)
  console.log(`Console errors: ${errors.length}${errors.length ? '\n  ' + errors.slice(0, 10).join('\n  ') : ''}`)
  if (stoppedApp) console.log('Stopped the app this session had started.')
}

async function status() {
  const state = readState()
  console.log(`Worktree: ${repoRoot}`)
  console.log(`App: ${baseURL} (${(await appIsUp()) ? 'up' : 'down'})`)
  console.log(state ? `Session \`${session}\` recording to ${show(state.dir)} since ${state.startedAt}` : 'No session open.')
}

function app() {
  console.log(`Starting the app on ${baseURL}`)
  const child = spawn(appCommand, { cwd: appDir, shell: true, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 0))
}

const [command, ...rest] = process.argv.slice(2)
// Pass-through for `npm run pw`: output and exit code straight from the CLI.
function passthrough(args) {
  const child = spawn(process.execPath, [cliPath, `-s=${session}`, ...args], { cwd: repoRoot, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 0))
}

const commands = { start, stop, status, app, cli: passthrough }
if (!commands[command]) {
  console.error('Usage: browse.mjs start [path] [--label name] [--headed] | stop | status | app | cli <args…>')
  process.exit(1)
}
await commands[command](rest)
