// The Android side of phone.mjs: the emulator's tools, the app on it, and the Playwright CLI in the app's
// WebView. Shared by the commands (phone.mjs) and the session's own process (phone-keeper.mjs).
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { MARK } from '../scripts/phone-lock.mjs'
import { repoRoot, session } from './env.mjs'

const exec = promisify(execFile)
const cliPath = createRequire(import.meta.url).resolve('@playwright/cli/playwright-cli.js')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const APP = 'io.github.effcamp.forklift.test' // the debug build
const ACTIVITY = `${APP}/io.github.effcamp.forklift.MainActivity`
export const sdk = process.env.ANDROID_HOME || '/opt/android-sdk'

// Outside the ports adb looks through for emulators (5555 to 5585), and an adb server of the session's
// own that looks for nothing itself: neither a plain `adb` nor another tool finds this emulator, and this
// one never finds a phone or an emulator started by hand.
export const CONSOLE_PORT = 5600
export const ADB_SERVER_PORT = 15037
const serial = `emulator-${CONSOLE_PORT}`
const ADB = { ANDROID_ADB_SERVER_PORT: String(ADB_SERVER_PORT), ADB_LOCAL_TRANSPORT_MAX_PORT: '5553', ADB_USB: '0', ADB_MDNS: '0' }

/** Runs `check` until it answers something, for at most `seconds`. */
export async function until(what, seconds, check) {
  for (const end = performance.now() + seconds * 1000; ;) {
    const got = await check()
    if (got) return got
    if (performance.now() > end) throw new Error(`${what}: still not after ${seconds} seconds`)
    await sleep(500)
  }
}

/**
 * The phone of a session, `{ mark, dir, attached, count }`. `attached` is the WebView the Playwright CLI is
 * on, `{ n, pid, port }`, and `count` how many it has been on; `note` is called when they change. Once
 * `over`, nothing more is run: the first adb command would start a server again.
 */
export function phoneOf(s, note = async () => {}) {
  const env = { ...process.env, ANDROID_HOME: sdk, ...ADB, [MARK]: s.mark }
  const adbPath = join(sdk, 'platform-tools/adb')

  async function adb(args, { timeout = 30_000, input, encoding = 'utf8' } = {}) {
    if (s.over) throw new Error('the session is over')
    const running = exec(adbPath, ['-s', serial, ...args], { env, timeout, encoding, maxBuffer: 256 * 1024 * 1024 })
    if (input !== undefined) running.child.stdin.end(input)
    return (await running).stdout
  }
  const sh = async (command, options) => (await adb(['shell', command], options)).trim()
  const quiet = (work) => work.catch(() => '')

  /** Which start of Android this is, once it is up; empty before. */
  const booted = () => quiet(sh('[ "$(getprop sys.boot_completed)" = 1 ] && pm path android >/dev/null && cat /proc/sys/kernel/random/boot_id', { timeout: 5000 }))
  /** Until the app has heard of what just happened (another zone), or a while has passed. */
  const heard = () => quiet(sh('am wait-for-broadcast-barrier', { timeout: 20_000 }))
  /** The same after a boot, which apps hear of one by one, seconds after Android is up. */
  const settled = () => quiet(sh('am wait-for-broadcast-idle', { timeout: 60_000 }))
  const pid = () => quiet(sh(`pidof ${APP}`))

  async function cli(args, { timeout = 60_000 } = {}) {
    return (await exec(process.execPath, [cliPath, `-s=${session}-phone`, ...args], { cwd: repoRoot, env, timeout, maxBuffer: 64 * 1024 * 1024 })).stdout
  }

  /** Lets go of the WebView, keeping its console, its requests and its trace in the session's folder. */
  async function detach() {
    const { attached } = s
    if (!attached) return
    s.attached = null
    const heading = attached.n > 1 ? `\n--- the app, opened again (${attached.n}) ---\n` : ''
    appendFileSync(join(s.dir, 'console.log'), heading + (await quiet(cli(['--raw', 'console', '--all']))))
    appendFileSync(join(s.dir, 'requests.txt'), heading + (await quiet(cli(['--raw', 'requests', '--all']))))
    await quiet(cli(['tracing-stop']))
    await quiet(cli(['detach']))
    await quiet(adb(['forward', '--remove', `tcp:${attached.port}`]))
    await note(s)
  }

  /** Puts the Playwright CLI on the app's WebView, unless it is there already. The app has to run. */
  async function attach() {
    const app = await until('The app is not running', 20, pid)
    if (s.attached?.pid === app) return
    await detach()
    const socket = `webview_devtools_remote_${app}`
    await until('The app shows no WebView', 30, () => quiet(sh(`grep -o ${socket} /proc/net/unix`)))
    const port = Number(await adb(['forward', 'tcp:0', `localabstract:${socket}`]))
    const n = (s.count ?? 0) + 1
    // One output folder for each WebView: tidy() makes trace/, trace-2/, ... of them.
    const outputDir = join(s.dir, `.pw-${n}`)
    mkdirSync(outputDir, { recursive: true })
    const config = join(outputDir, 'cli.config.json')
    writeFileSync(config, JSON.stringify({ outputDir }))
    await cli(['attach', `--cdp=http://127.0.0.1:${port}`, `--config=${config}`])
    await cli(['tracing-start'])
    s.attached = { n, pid: app, port }
    s.count = n
    await note(s)
  }

  /** Opens the app, at a screen ("/food") or with a link as a widget or a notification does ("forklift://food"). */
  async function open(to = '') {
    const link = to.includes('://')
    await sh(link ? `am start -W -a android.intent.action.VIEW -d '${to.replaceAll("'", '')}' ${APP}` : `am start -W -n ${ACTIVITY}`)
    await attach()
    if (to && !link) await cli(['goto', `https://localhost/#/${to.replace(/^\/?#?\/?/, '')}`])
  }

  /** The app's process ends as when Android needs its memory: its alarms and jobs stay, unlike after a force stop. */
  async function kill() {
    await detach()
    await sh('input keyevent HOME')
    await sleep(1000)
    const app = await pid()
    if (app) await sh(`run-as ${APP} kill -9 ${app}`)
  }

  const screenshot = async (file) => writeFileSync(file, await adb(['exec-out', 'screencap -p'], { encoding: 'buffer' }))

  return { env, adb, adbPath, sh, booted, heard, settled, pid, cli, attach, detach, open, kill, screenshot }
}

/** Gives a session's folder the names a browse session has: trace/ (trace-2/ for the app's second start, ...). */
export function tidy(dir) {
  for (const name of readdirSync(dir).filter((f) => f.startsWith('.pw-'))) {
    const n = Number(name.slice('.pw-'.length))
    const from = join(dir, name, 'traces')
    if (existsSync(from)) {
      const to = join(dir, n > 1 ? `trace-${n}` : 'trace')
      renameSync(from, to)
      for (const file of readdirSync(to)) if (/^trace-\d+\./.test(file)) renameSync(join(to, file), join(to, file.replace(/^trace-\d+/, 'trace')))
    }
    rmSync(join(dir, name), { recursive: true })
  }
}
