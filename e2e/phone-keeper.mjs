// The process behind a `pnpm phone` session (phone.mjs starts it). It holds the lock for as long as it
// lives, starts everything with the session's mark (scripts/phone-lock.mjs), records the screen, and ends
// it all: when asked to, when its worktree is gone, or when nobody has used it for a while.
import { spawn, spawnSync } from 'node:child_process'
import { accessSync, appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { endMarked, hold, lockName, scratchOf } from '../scripts/phone-lock.mjs'
import { PASSWORD } from './device.ts'
import { appDir, newSessionDir, repoRoot } from './env.mjs'
import { ADB_SERVER_PORT, APP, CONSOLE_PORT, phoneOf, sdk, sleep, tidy, until } from './phone-device.mjs'

process.chdir('/') // so that this process never stands in the way of removing its worktree
const options = JSON.parse(process.argv[2])
const name = lockName()
const id = `${process.pid}-${Date.now()}`
const session = {
  mark: `${name}:${id}`,
  pid: process.pid,
  worktree: repoRoot,
  branch: options.branch,
  label: options.label,
  startedAt: Date.now(),
  ready: false,
  dir: '',
  attached: null,
  count: 0
}
const phone = phoneOf(session)
const scratch = scratchOf(name)
const idleMs = Number(process.env.E2E_PHONE_IDLE_MINUTES || 120) * 60_000
const avd = process.env.E2E_AVD || 'forklift'
const image = 'system-images;android-37.0;google_apis;x86_64'
const androidDir = join(repoRoot, 'src/apps/android')
const apk = join(androidDir, 'app/build/outputs/apk/debug/app-debug.apk')
const apiPort = Number(process.env.GYM_API__PORT)
const tell = (message) => { if (process.connected) process.send(message) }
function log(line) {
  if (session.dir && existsSync(session.dir)) appendFileSync(join(session.dir, 'phone.log'), `${new Date().toISOString()} ${line}\n`)
  tell({ line })
}

let lastUsed = Date.now()
let closing = null

/** Starts a program of the session's, its output in the session's folder. */
function launch(command, args, { cwd = repoRoot, env, logTo }) {
  if (closing) throw new Error('the session is closing')
  const out = openSync(join(session.dir, logTo), 'a')
  const child = spawn(command, args, { cwd, env: { ...phone.env, ...env }, stdio: ['ignore', out, out] })
  closeSync(out)
  child.ended = new Promise((resolve) => {
    const end = (how) => {
      child.over = true
      resolve(how)
    }
    child.on('error', (e) => end(e.message))
    child.on('exit', (code, signal) => end(signal ?? code))
  })
  return child
}

async function finish(what, command, args, opts) {
  const code = await launch(command, args, opts).ended
  if (code !== 0) throw new Error(`${what} failed (${code}); see ${join(session.dir, opts.logTo)}`)
}

const answers = (port) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1', () => { socket.destroy(); resolve(true) })
  socket.on('error', () => resolve(false))
})

// ---- the start ----------------------------------------------------------------------------------

async function checkMachine() {
  const missing = (what) => new Error(`${what}. The one-time setup is in docs/DEV_ENVIRONMENT.md, "Building the Android app".`)
  if (!existsSync(join(sdk, 'emulator/emulator'))) throw missing(`No Android emulator in ${sdk} (ANDROID_HOME)`)
  if (!existsSync(join(sdk, image.replaceAll(';', '/')))) throw missing(`The system image ${image} is not installed`)
  try {
    accessSync('/dev/kvm', constants.R_OK | constants.W_OK)
  } catch {
    throw missing('This user cannot use /dev/kvm')
  }
  const free = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1]) / 1024 / 1024
  if (free < 7) throw new Error(`Only ${free.toFixed(1)} GB of memory is free; the emulator takes about 5. Try again when the machine is less busy.`)
  for (const port of [CONSOLE_PORT, CONSOLE_PORT + 1, ADB_SERVER_PORT]) {
    if (await answers(port)) throw new Error(`Port ${port} is taken by something no phone session started; it is left alone.`)
  }
}

async function build() {
  // `cap sync` writes this machine's paths into a tracked file: it goes back to what it was.
  const settings = join(androidDir, 'capacitor.settings.gradle')
  const before = readFileSync(settings)
  try {
    await finish('Building the app', 'pnpm', ['run', 'build:mobile'], { cwd: appDir, logTo: 'build.log' })
    // No daemons, Gradle's or Kotlin's: another worktree's build could join one, and lose it when this session ends.
    await finish('Building the APK', './gradlew', ['assembleDebug', '--no-daemon', '-Pkotlin.compiler.execution.strategy=in-process', '--console=plain'], { cwd: androidDir, logTo: 'build.log' })
  } finally {
    if (existsSync(settings)) writeFileSync(settings, before)
  }
  log('built the debug APK')
}

const health = () => fetch(`http://127.0.0.1:${apiPort}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null)

/** This worktree's API, and its database: the ones that run already, or its own. */
async function server() {
  const running = await health()
  if (running && running.version !== 'dev') throw new Error(`What answers on port ${apiPort} is not a development API; it is left alone.`)
  if (running) return log(`using the API that already runs on port ${apiPort}`)
  // `dev.mjs db` replaces a running database, so one somebody started by hand is used as it is.
  const services = (await answers(Number(process.env.POSTGRES_PORT))) ? ['gym-api'] : ['db', 'gym-api']
  const child = launch(process.execPath, ['scripts/dev.mjs', ...services], { env: { NUTRITION_SEED_ON_START: '1' }, logTo: 'server.log' })
  await until('The API does not answer', 120, async () => {
    if (child.over) throw new Error(`The API did not start; see ${join(session.dir, 'server.log')}`)
    return health()
  })
  log(`started the API on port ${apiPort}`)
}

async function boot() {
  if (!existsSync(join(process.env.ANDROID_AVD_HOME || join(homedir(), '.android/avd'), `${avd}.ini`))) {
    if (avd !== 'forklift') throw new Error(`There is no AVD called ${avd} (E2E_AVD)`)
    const made = spawnSync(join(sdk, 'cmdline-tools/latest/bin/avdmanager'), ['create', 'avd', '-n', avd, '-k', image, '-d', 'pixel_7'], { input: 'no\n', encoding: 'utf8', env: phone.env })
    if (made.status !== 0) throw new Error(`Could not make the AVD ${avd}: ${made.stderr}`)
    log(`made the AVD ${avd}`)
  }
  if (closing) throw new Error('the session is closing') // or this server would outlive it
  spawnSync(phone.adbPath, ['start-server'], { env: phone.env })
  // Its helper netsimd is found through XDG_RUNTIME_DIR and shared by all emulators: this one gets its own.
  // -read-only: what happens on this phone is thrown away with it, so every session starts from the same one.
  const emulator = launch(join(sdk, 'emulator/emulator'), [
    '-avd', avd, '-read-only', '-port', String(CONSOLE_PORT), '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-gpu', 'swiftshader_indirect'
  ], { env: { TMPDIR: scratch, XDG_RUNTIME_DIR: scratch }, logTo: 'emulator.log' })
  emulator.on('exit', (code) => {
    if (!session.ready || closing) return
    log(`the emulator stopped by itself (${code}); closing the session`)
    void close()
  })
  await until('Android is not up', 240, () => {
    if (emulator.over) throw new Error(`The emulator stopped; see ${join(session.dir, 'emulator.log')}`)
    return phone.booted()
  })
  log('Android is up')
}

/** Signs the app in to the API as the owner, the way the app keeps it itself: its save, and the token in
 *  the file it has beside that (src/apps/client/store/profile/save.ts, lib/remote.ts). */
async function pair() {
  const signIn = async (route, body) => {
    const r = await fetch(`http://127.0.0.1:${apiPort}/api/${route}/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://localhost' },
      body: JSON.stringify({ ...body, password: PASSWORD, label: 'Emulator' })
    })
    return r.ok ? r.json() : null
  }
  const owner = (await signIn('register', { name: 'Lifter' })) ?? (await signIn('login', {}))
  if (!owner) return log('NOT signed in: this worktree\'s owner has another password than e2e/device.ts. Connect by hand.')
  // 10.0.2.2 is this machine as the emulator sees it, over its network: offline really is offline.
  const base = `http://10.0.2.2:${apiPort}`
  const files = {
    'forklift-token.json': { token: owner.token, server: base },
    'forklift-save.json': { v: 2, user: owner.user, owner: owner.user.id, pairing: { base } }
  }
  for (const [name, what] of Object.entries(files))
    await phone.sh(`run-as ${APP} sh -c 'mkdir -p files && cat > files/${name}'`, { input: JSON.stringify(what) })
  log(`signed the app in to ${base} (password: ${PASSWORD})`)
}

async function install() {
  await phone.adb(['install', '-r', ...(options.ask ? [] : ['-g']), apk], { timeout: 180_000 })
  if (!options.ask) await phone.sh(`appops set ${APP} SCHEDULE_EXACT_ALARM allow`)
}

// ---- the recording ------------------------------------------------------------------------------

const onPhone = (n) => `/data/local/tmp/forklift-${n}.mp4`
let recorder = null
let parts = 0

/** Records the whole screen until stopRecording(). Each part is a file: Android can't go on over a reboot. */
function record() {
  const n = ++parts
  const child = launch(phone.adbPath, ['-s', `emulator-${CONSOLE_PORT}`, 'shell', `screenrecord --time-limit 0 --size 720x1600 --bit-rate 4M ${onPhone(n)}`], { logTo: 'phone.log' })
  recorder = { n, child }
  child.on('exit', () => { if (recorder?.child === child && !closing) void recordAgain(n) })
}

const fetchPart = (n) => phone.adb(['pull', onPhone(n), join(session.dir, n > 1 ? `video-${n}.mp4` : 'video.mp4')], { timeout: 60_000 })

/**
 * It ended, and not by us: the phone was rebooted by hand, say. The next part starts when it is back; this
 * one may not play, if Android had no time to finish it.
 */
async function recordAgain(n) {
  recorder = null
  log(`the recording stopped by itself (part ${n})`)
  await sleep(3000)
  await until('Android is not up', 240, phone.booted)
  await fetchPart(n).catch((e) => log(`part ${n} is lost: ${e.message}`))
  if (!recorder && !closing && parts < 20) record()
}

async function stopRecording() {
  if (!recorder) return
  const { n, child } = recorder
  recorder = null
  await phone.sh('pkill -INT screenrecord').catch(() => {})
  await Promise.race([child.ended, sleep(10_000)])
  await fetchPart(n)
}

async function reboot() {
  const before = await until('Android is not up', 30, phone.booted)
  await phone.detach()
  await stopRecording().catch((e) => log(`could not save the video so far: ${e.message}`))
  await phone.adb(['reboot'])
  await until('Android is not back up', 240, async () => {
    const now = await phone.booted()
    return now && now !== before
  })
  record()
  await phone.settled()
  return { ok: true }
}

// ---- the end ------------------------------------------------------------------------------------

async function save() {
  const step = (what, work) => work().catch((e) => log(`could not save ${what}: ${e.message}`))
  await step('the last screen', () => phone.screenshot(join(session.dir, 'final.png')))
  await step('the app\'s trace and console', phone.detach)
  await step('the video', stopRecording)
  await step('the system log', async () => appendFileSync(join(session.dir, 'logcat.txt'), await phone.adb(['logcat', '-d'])))
}

async function leave() {
  await lock.release()
  process.exit()
}

/** Saves what there is, ends everything the session started, and lets go of the lock. */
function close() {
  closing ??= (async () => {
    const there = existsSync(join(repoRoot, '.git'))
    if (session.ready && there) await save()
    session.over = true
    let trouble
    await endMarked(name).catch((e) => { trouble = e.message })
    rmSync(scratch, { recursive: true, force: true })
    if (trouble) log(trouble)
    const keeps = session.dir && existsSync(session.dir)
    if (keeps) tidy(session.dir)
    // the answer to who asked goes out first
    setTimeout(() => void leave(), 200)
    return { dir: session.dir, files: keeps ? readdirSync(session.dir) : [], trouble }
  })()
  return closing
}

const lock = await hold(name, async ({ cmd, worktree, attached, count }) => {
  if (cmd === 'info') return { ...session, clearing: closing !== null }
  if (worktree !== repoRoot) return { refused: session }
  lastUsed = Date.now()
  if (cmd === 'stop') return close()
  if (closing) throw new Error('The session is closing.')
  if (!session.ready) throw new Error('The session is still starting.')
  if (cmd === 'reboot') return reboot()
  if (cmd === 'note') Object.assign(session, { attached, count })
  return session
})
if (!lock) {
  tell({ taken: true })
  process.disconnect()
  process.exit()
}

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void close())
process.on('SIGHUP', () => {})
const fail = (e) => {
  if (closing) return
  log(e instanceof Error ? e.message : String(e))
  void close()
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
// `start` was stopped before it was done: nobody is waiting for this phone.
const abandoned = () => { if (!session.ready) void close() }
process.on('disconnect', abandoned)
if (!process.connected) abandoned()
setInterval(() => {
  if (closing) return
  if (!existsSync(join(repoRoot, '.git'))) void close()
  else if (session.ready && Date.now() - lastUsed > idleMs) {
    log(`nobody has used it for ${idleMs / 60_000} minutes; closing the session`)
    void close()
  }
}, 2000)

try {
  await endMarked(name) // what a killed session left
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true, mode: 0o700 })
  await checkMachine()
  session.dir = newSessionDir(options.label)
  if (!options.build && !existsSync(apk)) throw new Error('There is no debug APK yet: start without --no-build.')
  await Promise.all([options.build && build(), server(), boot()])
  await install()
  await pair()
  record()
  await phone.open(options.to)
  session.ready = true
  lastUsed = Date.now()
  tell({ ready: session })
} catch (e) {
  fail(e)
}
