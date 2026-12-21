// The lock around the one Android emulator of `pnpm phone` (e2e/phone.mjs), and the clean-up of what a
// session started.
//
// The lock is a socket the session's own process listens on, by a name in Linux's abstract namespace:
// no file, so nothing to go stale. The kernel lets one process have the name and frees it the moment
// that process is gone, however it went. Whoever connects is told who has it.
//
// Everything a session starts gets FORKLIFT_PHONE_SESSION=<lock>:<session> in its environment, which its
// children inherit, and its database container has it as a label. That is the only thing either is ever
// stopped by: never a name, a port or a saved process id, which could be someone else's by now. Whoever holds the lock knows that any other session's
// processes are leftovers of one that was killed.
//
// Linux only (/proc and the abstract namespace), as the emulator's KVM is. Plain Node, no dependencies.

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs'
import net from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const MARK = 'FORKLIFT_PHONE_SESSION'

/**
 * One lock per user. The network namespace is in the name because the socket's name only counts within
 * it: a process in another one could not see the lock, and must not take this one's session for a leftover.
 */
export function lockName() {
  if (process.platform !== 'linux') throw new Error('pnpm phone needs Linux with KVM')
  const uid = process.getuid?.() ?? 0
  return process.env.FORKLIFT_PHONE_LOCK || `forklift-phone-${uid}-${/\d+/.exec(readlinkSync('/proc/self/ns/net'))?.[0]}`
}

/**
 * Where a session keeps the emulator's throwaway disk (over 1 GB): not in /tmp, which may be memory. Only
 * the lock's holder uses it, so whatever is in it at a start was left by a session that was killed.
 */
export const scratchOf = (name) => join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), name)

const address = (name) => `\0${name}`

/** What a request that comes in pieces says, once its line is whole. */
function onLine(socket, fn) {
  let text = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk) => {
    if (text.includes('\n')) return
    text += chunk
    if (!text.includes('\n')) return
    let said
    try {
      said = JSON.parse(text.slice(0, text.indexOf('\n')))
    } catch {
      socket.destroy() // not one of ours
      return
    }
    fn(said)
  })
}

/**
 * Takes the lock, or answers null when someone has it. `answer(request)` replies to those who ask;
 * `{ cmd: 'wait' }` gets no reply, only the end of the connection when the lock is free.
 */
export function hold(name, answer) {
  return new Promise((resolve, reject) => {
    const open = new Set()
    const server = net.createServer((socket) => {
      open.add(socket)
      socket.on('close', () => open.delete(socket))
      socket.on('error', () => {})
      onLine(socket, async (request) => {
        if (request.cmd === 'wait') return
        let reply
        try {
          reply = await answer(request)
        } catch (e) {
          reply = { error: e instanceof Error ? e.message : String(e) }
        }
        socket.end(JSON.stringify(reply) + '\n')
      })
    })
    server.on('error', (e) => {
      if ('code' in e && e.code === 'EADDRINUSE') resolve(null)
      else reject(e instanceof Error ? e : new Error(String(e)))
    })
    server.listen(address(name), () => {
      resolve({
        release: () => new Promise((done) => {
          server.close(() => done())
          for (const socket of open) socket.end(() => socket.destroy())
        })
      })
    })
  })
}

/**
 * Asks whoever holds the lock. Null when nobody does, or when they were gone before they answered; an
 * `error` when they say nothing for `patience` ms.
 */
export function ask(name, request, { patience = 15_000 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect(address(name), () => socket.write(JSON.stringify(request) + '\n'))
    onLine(socket, resolve)
    socket.on('error', () => resolve(null))
    socket.on('close', () => resolve(null))
    socket.setTimeout(patience, () => {
      resolve({ error: 'The process that has the emulator does not answer.' })
      socket.destroy()
    })
  })
}

/** Resolves when whoever holds the lock now lets go of it, or at once when nobody does. */
export const whenFree = (name) => ask(name, { cmd: 'wait' }, { patience: 0 })

function sessionOf(pid) {
  try {
    const vars = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
    return vars.find((v) => v.startsWith(`${MARK}=`))?.slice(MARK.length + 1) ?? null
  } catch {
    return null // another user's process, or one that has just ended
  }
}

/** The running processes of this lock's sessions. */
export function marked(name) {
  return readdirSync('/proc').filter((f) => /^\d+$/.test(f)).map((pid) => ({ pid: Number(pid), session: sessionOf(pid) }))
    .filter((p) => p.pid !== process.pid && p.session?.startsWith(`${name}:`))
}

/** Its containers: one outlives the docker client that ran it when that had to be forced. */
function endContainers(name) {
  const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).stdout ?? ''
  const all = docker('ps', '-a', '--filter', `label=${MARK}`, '--format', `{{.ID}}\t{{.Label "${MARK}"}}`)
  const ids = all.split('\n').map((l) => l.split('\t')).filter(([, mark]) => mark?.startsWith(`${name}:`)).map(([id]) => id)
  if (!ids.length) return
  docker('stop', '--signal', 'SIGINT', '--timeout', '8', ...ids) // Postgres: now, whoever is connected
  docker('rm', '--force', ...ids)
}

/**
 * Ends every process and container of this lock's sessions; only the lock's holder may call it. Each is asked once
 * (docker's client gives up on its container when asked again) and forced after `grace` ms. It looks again until there are
 * none, since the emulator starts an adb on its way out. Answers how many there were.
 */
export async function endMarked(name, { grace = 10_000 } = {}) {
  const asked = new Set()
  const start = performance.now()
  for (;;) {
    const left = marked(name)
    if (!left.length) {
      endContainers(name)
      return asked.size
    }
    const spent = performance.now() - start
    if (spent > grace + 10_000) throw new Error(`these would not stop: ${left.map((p) => p.pid).join(', ')}`)
    for (const { pid } of left) {
      if (asked.has(pid) && spent < grace) continue
      asked.add(pid)
      try {
        process.kill(pid, spent < grace ? 'SIGTERM' : 'SIGKILL')
      } catch {
        // ended by itself meanwhile
      }
    }
    await new Promise((r) => setTimeout(r, 200))
  }
}

/** When no session is open: ends what a killed one left behind. */
export async function sweep(name) {
  const held = await hold(name, () => ({ clearing: true, error: 'Clearing up after a session that was killed. Try again in a moment.' }))
  if (!held) return
  try {
    const ended = await endMarked(name)
    rmSync(scratchOf(name), { recursive: true, force: true })
    if (ended) console.log(`Stopped ${ended} leftover processes of a session that was killed.`)
  } finally {
    await held.release()
  }
}

/** For `worktree.mjs rm`: a session of that worktree ends before its folder goes. */
export async function closeSessionOf(worktree) {
  if (process.platform !== 'linux') return
  const reply = await ask(lockName(), { cmd: 'stop', worktree }, { patience: 180_000 })
  if (!reply) await sweep(lockName())
  else if (reply.files) console.log('closed its Android session')
}
