#!/usr/bin/env node
// Recorded sessions in the Android app, on an emulator: what `pnpm browse` is for the browser.
const HELP = `  pnpm phone start [screen] [--label <name>]
                              build this worktree's debug APK, start the emulator and this worktree's API,
                              install the app, sign it in, record the whole screen, open <screen> (/food)
      --wait                  wait for the emulator when another session has it
      --no-build              install the APK that is there already
      --ask                   grant no permissions, so the app has to ask for them
  pnpm phone stop             save the recording, the trace, the logs and a last screenshot, and stop
                              everything the session started
  pnpm phone status           who has the emulator, and since when

  pnpm phone pw <command>     drive the app's page as \`pnpm pw\` does the browser: snapshot, click e12, ...
  pnpm phone tap <words>      tap the button or line with these words, anywhere on the screen (a dialog, a
                              notification); --shade opens the notifications first
  pnpm phone screen           the words on the screen now
  pnpm phone shot [name]      a screenshot in the session's folder
  pnpm phone notifications    what the app's notifications say, and their buttons
  pnpm phone alarms           the alarms the app has set
  pnpm phone time <when>      set the clock: 21:29:50, 2026-04-21T21:29, +30m, or \`real\`
  pnpm phone zone <zone>      set the time zone: Europe/Lisbon
  pnpm phone offline | online
  pnpm phone kill             end the app's process as Android does to free memory; its alarms stay
  pnpm phone open [screen|link]  open the app (again), at /food or with a link such as forklift://food
  pnpm phone reboot
  pnpm phone adb <arguments>  anything else, on this emulator
`
// Only one session at a time on a machine: the emulator takes about 5 GB of memory. The rules of the lock
// are in scripts/phone-lock.mjs, the session's own process is phone-keeper.mjs.
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ask, endMarked, hold, lockName, whenFree } from '../scripts/phone-lock.mjs'
import { repoRoot } from './env.mjs'
import { alarmsOf, findWords, notificationsOf, onScreen } from './phone-dumps.mjs'
import { APP, CONSOLE_PORT, phoneOf, scratch, until } from './phone-device.mjs'

const lock = lockName()
const show = (path) => relative(process.cwd(), path) || '.'
const stopWith = (message) => {
  console.error(message)
  process.exit(1)
}

function whoHasIt(s) {
  const since = new Date(s.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const minutes = Math.round((Date.now() - s.startedAt) / 60_000)
  return `worktree ${s.worktree} (${s.branch || 'no branch'}${s.label ? `, "${s.label}"` : ''}) has had the emulator since ${since}, ${minutes} min`
}

/** With no session open: ends what a killed one left behind. */
async function sweep() {
  const held = await hold(lock, () => ({ error: 'Clearing up after a session that was killed. Try again in a moment.' }))
  if (!held) return
  const ended = await endMarked(lock)
  rmSync(scratch, { recursive: true, force: true })
  await held.release()
  if (ended) console.log(`Stopped ${ended} leftover processes of a session that was killed.`)
}

/** This worktree's open session, or the end of the command. */
async function mine() {
  const s = await ask(lock, { cmd: 'use', worktree: repoRoot })
  if (!s) stopWith('No session is open. Start one with `pnpm phone start`.')
  if (s.refused) stopWith(`Not yours: ${whoHasIt(s.refused)}.`)
  if (s.error) stopWith(s.error)
  return phoneOf(s, ({ attached, count }) => ask(lock, { cmd: 'note', worktree: repoRoot, attached, count }))
}

function flag(args, name) {
  const at = args.indexOf(name)
  return at >= 0 && args.splice(at, 1).length > 0
}

// ---- start, stop, status ------------------------------------------------------------------------

/** Starts the session's process and follows it until the phone is ready. False: another one has the lock. */
function keeper(options) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./phone-keeper.mjs', import.meta.url)), JSON.stringify(options)], {
      cwd: repoRoot, detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    })
    // Not inherited: `pnpm phone start | tail` would wait for the whole session to end.
    child.stderr.pipe(process.stderr)
    let answered = false
    const answer = (s) => {
      answered = true
      resolve(s)
    }
    child.on('message', (m) => {
      if (m.line) console.log(m.line)
      if (m.taken) answer(false)
      if (m.ready) {
        child.disconnect()
        child.stderr.destroy()
        child.unref()
        answer(m.ready)
      }
    })
    // It has said why, and cleared up after itself, unless it was killed.
    child.on('exit', (code, signal) => { if (!answered) stopWith(signal || code ? `The session's process ended (${signal ?? code}).` : 'No session was started.') })
  })
}

async function start(args) {
  const labelAt = args.indexOf('--label')
  const label = labelAt >= 0 ? (args.splice(labelAt, 2)[1] ?? '') : ''
  const wait = flag(args, '--wait')
  const options = { label, build: !flag(args, '--no-build'), ask: flag(args, '--ask') }
  const unknown = args.find((a) => a.startsWith('--'))
  if (unknown) stopWith(`Unknown option ${unknown}\n\n${HELP}`)
  options.to = args[0] ?? ''
  options.branch = execFileSync('git', ['branch', '--show-current'], { cwd: repoRoot, encoding: 'utf8' }).trim()

  let s
  while (!(s = await keeper(options))) {
    const other = await ask(lock, { cmd: 'info' })
    if (!other) continue // it has just let go
    if (other.error) stopWith(other.error)
    if (other.worktree === repoRoot) stopWith('A session is already open in this worktree. Run `pnpm phone stop` first.')
    if (!wait) stopWith(`Taken: ${whoHasIt(other)}.\n\`pnpm phone start --wait\` waits for it.`)
    console.log(`Waiting: ${whoHasIt(other)}.`)
    await whenFree(lock)
  }
  console.log(`
Recording the phone's screen to ${show(s.dir)}
Drive the app with \`pnpm phone pw <command>\` (snapshot, click <ref>, ...), and the rest of the phone with
\`pnpm phone tap <words>\`, notifications, time, offline, ... (\`pnpm phone\` lists them).
Finish with \`pnpm phone stop\`.`)
}

async function stop() {
  const reply = await ask(lock, { cmd: 'stop', worktree: repoRoot })
  if (reply?.refused) stopWith(`Not yours to stop: ${whoHasIt(reply.refused)}.`)
  if (reply?.error) stopWith(reply.error)
  if (!reply) {
    await sweep()
    stopWith('No session is open.')
  }
  await whenFree(lock)
  if (!reply.dir) return console.log('Stopped.')
  console.log(`Session saved to ${show(reply.dir)}:`)
  for (const f of readdirSync(reply.dir)) console.log(`  ${f}`)
  if (reply.trouble) stopWith(reply.trouble)
  console.log('Stopped everything the session had started.')
}

async function status() {
  const s = await ask(lock, { cmd: 'info' })
  if (!s) {
    await sweep()
    return console.log('No session is open: the emulator is free.')
  }
  if (s.error) return console.log(s.error)
  if (s.worktree !== repoRoot) return console.log(`Taken: ${whoHasIt(s)}.`)
  console.log(`Yours: ${whoHasIt(s)}.\n${s.ready ? `Recording to ${show(s.dir)}` : 'Still starting.'}`)
}

// ---- the phone ----------------------------------------------------------------------------------

async function pw(args) {
  const phone = await mine()
  await phone.attach()
  try {
    process.stdout.write(await phone.cli(args))
  } catch (e) {
    process.stdout.write(e.stdout ?? '')
    stopWith(e.stderr || e.message)
  }
}

async function adb(args) {
  const phone = await mine()
  const child = spawn(phone.adbPath, ['-s', `emulator-${CONSOLE_PORT}`, ...args], { env: phone.env, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 1))
}

const look = async (phone) => onScreen(await phone.adb(['exec-out', 'uiautomator dump /dev/tty']).catch(() => ''))

async function tap(args) {
  const shade = flag(args, '--shade')
  const words = args.join(' ')
  if (!words) stopWith('Say what to tap: pnpm phone tap "Mark as taken"')
  const phone = await mine()
  if (shade) await phone.sh('cmd statusbar expand-notifications')
  // Things slide into place: it has to be in the same spot twice.
  let last = null
  const found = await until(`Nothing on the screen says "${words}"`, 15, async () => {
    const now = findWords(await look(phone), words)
    const still = now && last && now.x === last.x && now.y === last.y
    last = now
    return still ? now : null
  })
  await phone.sh(`input tap ${found.x} ${found.y}`)
  console.log(`Tapped "${found.text || found.desc}" at ${found.x},${found.y}`)
}

async function screen() {
  const phone = await mine()
  // Android gives no answer while something moves.
  const words = await until('Android could not read the screen', 15, async () => {
    const seen = await look(phone)
    return seen.length ? seen : null
  })
  for (const { text, desc, x, y } of words) console.log(`${x},${y}\t${text || desc}`)
}

async function shot([name = `shot-${Date.now()}`]) {
  const s = await ask(lock, { cmd: 'info' })
  const phone = await mine()
  const file = join(s.dir, `${name.replace(/\.png$/, '').replace(/[^\w.-]+/g, '-')}.png`)
  await phone.screenshot(file)
  console.log(show(file))
}

async function notifications() {
  const list = notificationsOf(await (await mine()).sh('dumpsys notification --noredact'), APP)
  if (!list.length) console.log('The app shows no notifications.')
  for (const n of list) console.log(`${n.title}\n  ${n.text}\n  channel ${n.channel}; buttons: ${n.buttons.join(' | ') || 'none'}`)
}

async function alarms() {
  const list = alarmsOf(await (await mine()).sh('dumpsys alarm'), APP)
  if (!list.length) console.log('The app has set no alarms.')
  for (const a of list) console.log(`${a.at}  ${a.exact ? 'exact  ' : 'inexact'}  ${a.tag}`)
}

/** The phone works the moment out itself, in its own zone. */
async function momentOf(phone, when) {
  const later = /^\+(\d+)([smh])$/.exec(when)
  if (later) return Number(await phone.sh('date +%s')) + Number(later[1]) * { s: 1, m: 60, h: 3600 }[later[2]]
  const at = /^(?:(\d{4}-\d\d-\d\d)[T ])?(\d\d:\d\d)(:\d\d)?$/.exec(when)
  if (!at) stopWith('When? 21:29:50, 2026-04-21T21:29, +30m, or real')
  const day = at[1] ?? (await phone.sh('date +%F'))
  return Number(await phone.sh(`date -d '${day} ${at[2]}${at[3] ?? ':00'}' +%s`))
}

async function time([when = '']) {
  const phone = await mine()
  const ms = when === 'real' ? Date.now() : (await momentOf(phone, when)) * 1000
  await phone.sh(`settings put global auto_time 0; cmd alarm set-time ${ms}`)
  await phone.heard()
  console.log(await phone.sh('date'))
}

async function zone([to = '']) {
  if (!/^[\w+-]+(\/[\w+-]+)*$/.test(to)) stopWith('Which zone? Such as Europe/Lisbon')
  const phone = await mine()
  await phone.sh(`settings put global auto_time_zone 0; cmd alarm set-timezone ${to}`)
  await phone.heard()
  console.log(await phone.sh('getprop persist.sys.timezone; date'))
}

const connection = (on) => async () => {
  const phone = await mine()
  await phone.sh(`cmd connectivity airplane-mode ${on ? 'disable' : 'enable'}`)
  await until(`The phone is still ${on ? 'offline' : 'online'}`, 30, async () =>
    (await phone.sh('ip route get 10.0.2.2 >/dev/null 2>&1 && echo on || echo off')) === (on ? 'on' : 'off'))
  console.log(on ? 'Online.' : 'Offline (airplane mode).')
}

async function kill() {
  await (await mine()).kill()
  console.log('The app\'s process is gone. `pnpm phone open` starts it again.')
}

async function open([to]) {
  await (await mine()).open(to)
}

async function reboot() {
  await mine()
  console.log('Rebooting; the recording goes on in a new file.')
  const reply = await ask(lock, { cmd: 'reboot', worktree: repoRoot })
  if (!reply?.ok) stopWith(reply?.error ?? 'The session ended.')
  console.log('Android is up. The app is not open: `pnpm phone open`.')
}

const commands = { start, stop, status, pw, adb, tap, screen, shot, notifications, alarms, time, zone, offline: connection(false), online: connection(true), kill, open, reboot }
const [command, ...rest] = process.argv.slice(2)
if (!Object.hasOwn(commands, command ?? '')) stopWith(HELP)
try {
  await commands[command](rest)
} catch (e) {
  stopWith(e instanceof Error ? e.message : String(e))
}
