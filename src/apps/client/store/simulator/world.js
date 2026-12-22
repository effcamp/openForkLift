/* What the simulated apps run in: each start of the app is a process of its own on a device of its own, with that
   device's storage, files, clock, timers and connection. The code of the app runs as it is. What it reaches for
   (localStorage, the phone's files, Date, timers, a request) is found by the process it runs in, so two devices
   can run side by side, and one can be stopped in the middle of a write: from then on nothing it does has any
   effect, as when Android ends an app.

   Nothing in here knows what the app keeps where. That is what lets the same runs go on when it keeps it in
   another way. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { instantAt } from '@forklift/core/time'
import { pretendServer } from '@forklift/db/pretend-server'
import { phoneFiles, saveFilePlugin } from '../../test/utils/phone-files.ts'

const running = new AsyncLocalStorage()
const real = { setTimeout, clearTimeout, setImmediate, Date, random: Math.random, localStorage: globalThis.localStorage }

export const START = instantAt('2026-12-01', '12:00', 'UTC')
export const USER = { id: 'me', name: 'Me' }
export const BASE = 'https://gym.example.com'

/** A random number generator of its own: the same seed gives the same numbers. */
export function randomFrom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A dynamic import of the app takes a few turns of the event loop to be there, also when it was loaded before.
const TURNS = 4

const offline = () => new Error('offline')
const size = map => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0)

let world = null
const here = () => running.getStore()
const now = () => (here() ? world.clock + here().device.skew : world ? world.clock : real.Date.now())

/** One world: a server and the devices the scenario names. */
export function createWorld({ page = 1000 } = {}) {
  const w = {
    clock: START,
    server: pretendServer({ now: () => w.clock }),
    devices: {},
    page,
    /** The simulator's own test breaks something on purpose here (faults.js). */
    fault: {},
    /** What the server does when an app asks it to switch the unit (play.js, which has to know of it). */
    switchUnit: (_d, to, convert) => w.server.switchUnit(to, convert),
    /** Told of each push and pull that reaches the server, when a run is played again to be read. */
    trace: null,

    device(name, { phone, skew = 0 }) {
      return (w.devices[name] = {
        name, phone, skew,
        storage: new Map(), files: new Map(), secrets: new Map(),
        process: null,
        /** Whether the server knows it as signed in. */
        session: false,
        /** How often it had an answer from the server. */
        answers: 0,
        /** 'up', 'down' (nothing arrives), 'deaf' (it arrives, the answer is lost), 'slow' (both wait on `wire`). */
        link: 'up',
        wire: [],
        /** What happens once the server has switched the unit for it: 'lost', the connection is gone before the answer is
            there; 'stopped', the app is. `backIn`: in how many steps such a connection is there again. */
        afterSwitch: null, backIn: 0,
        /** How much more fits, in characters; null: enough. `disk`: what all the phone's files
            may come to. */
        room: null, disk: Infinity,
        /** Writes that were refused for want of room, so far. */
        refused: { storage: 0, files: 0 },
        /** Whether the app has heard the server's time, and soon enough, since this device's clock was last changed. */
        clockKnown: true,
      })
    },

    /** Runs `run` as the app on a device; whatever it starts goes on as that app. */
    inside: (p, run) => running.run(p, run),

    /** A new process on a device: the app is started, not yet its code loaded. */
    boot: d => (d.process = { device: d, dead: false, stopIn: null, timers: new Map(), listeners: [] }),
    kill(d) {
      const p = d.process
      if (!p) return
      p.dead = true
      p.timers.clear()
      p.listeners = []
    },
    /** The app is stopped at the `n`th write from now. */
    stopIn(d, n) { d.process.stopIn = n },

    /** What the browser or the phone tells the app: 'online', 'visibilitychange', 'pagehide'. */
    async tell(d, type) {
      const p = d.process
      if (!p || p.dead) return
      for (const l of p.listeners.slice()) if (l.type === type && !p.dead) w.inside(p, () => l.fn({ type, persisted: true }))
      await w.idle()
    },

    /** Everything that can go on by itself has. */
    async idle() {
      do for (let i = 0; i < TURNS; i++) await new Promise(r => real.setImmediate(r))
      while (w.goOff(w.clock))
    },
    /** The next timer due by `until` goes off; false when there is none. */
    goOff(until) {
      let next = null
      for (const d of Object.values(w.devices))
        for (const [id, t] of d.process?.timers ?? []) if (t.at <= until && (!next || t.at < next.t.at)) next = { p: d.process, id, t }
      if (!next) return false
      w.clock = Math.max(w.clock, next.t.at)
      next.p.timers.delete(next.id)
      w.inside(next.p, next.t.run)
      return true
    },

    /** Time goes by, and the timers of every app that runs go off in their order. */
    async pass(ms) {
      const until = w.clock + ms
      while (w.goOff(until)) await w.idle()
      w.clock = until
    },

    /** Something on its way arrives, or is lost. */
    async carry(d, i, lost) {
      const [m] = d.wire.splice(i, 1)
      await (lost ? m.lose() : m.arrive())
      await w.idle()
    },
  }
  world = w
  return w
}

// ---------------------------------------------------------------- the server, as a device reaches it

const secondsOf = at => (at > START - 1e9 ? `at ${(at - START) / 1000} s` : 'at no known time')
const recordText = r => `${r.kind} ${r.id}${r.version ? ' version ' + r.version : ''} ${r.deleted ? 'deleted' : JSON.stringify(r.data).slice(0, 160)}${r.ord == null ? '' : ' place ' + r.ord}${r.unit ? ' ' + r.unit : ''}`

// What the device last heard of the server, in its question: services/api/server.ts heardIn.
const heardIn = o => (o.start != null && o.read != null ? { start: o.start, read: Number(o.read) } : undefined)

function pushed(d, { changes: all, ...asked }) {
  const { server, clock } = world
  const { putBackTo } = server.serverStart(heardIn(asked))
  const changes = putBackTo === null ? all : [] // as services/api: such a push writes nothing
  const push = world.fault.push ?? ((s, _d, c) => s.applyChanges(c))
  const results = push(server, d, changes)
  world.trace?.(putBackTo !== null ? `${d.name} sends, and is told the server was put back`
    : `${d.name} sends ${changes.map((c, i) => `${recordText(c)}, made on ${c.baseVersion}, ${secondsOf(c.at)}: ${results[i].status}`).join('; ')}`)
  return { results, cursor: server.cursor(), ...server.serverStart(), putBackTo, now: clock }
}
function pulled(d, asked) {
  const { server, clock } = world
  const got = server.changesSince(Number(asked.since) || 0, world.page)
  if (got.records.length) world.trace?.(`${d.name} gets ${got.records.map(recordText).join('; ')}`)
  return { ...(world.fault.pull?.(server, d, got) ?? got), ...server.serverStart(heardIn(asked)), now: clock }
}

function switched(d, { unit, convert, ...asked }) {
  const { server, clock } = world
  const was = server.serverStart(heardIn(asked))
  const is = was.putBackTo === null ? world.switchUnit(d, unit, convert) : server.unitSwitch()
  world.trace?.(`${d.name} asks for ${unit}, ${convert ? 'converted' : 'only the label'}${was.putBackTo === null ? '' : ', and is told the server was put back'}`)
  const then = d.afterSwitch
  d.afterSwitch = null
  if (then === 'stopped') world.kill(d)
  if (then === 'lost') Object.assign(d, { link: 'down', backIn: 5 })
  if (then) throw offline()
  return { ...is, ...was, now: clock }
}

const ROUTES = {
  '/api/config': d => ({ signed_in: d.session }),
  '/api/login/device': d => { d.session = true; return { token: 'token', user: USER } },
  '/api/login/password': d => { d.session = true; return { user: USER } },
  '/api/logout': d => { d.session = false; return { ok: true } },
}
const SIGNED_IN = {
  '/api/me': () => ({ user: USER }),
  '/api/gym/unit': (d, _asked, body) => switched(d, body),
  '/api/gym/sync': (d, asked, body) => (body ? pushed(d, body) : pulled(d, asked)),
}
function answer(d, path, opts) {
  const { pathname, searchParams } = new URL(path, 'http://x')
  if (ROUTES[pathname]) return ROUTES[pathname](d)
  if (!d.session) throw Object.assign(new Error('not signed in'), { status: 401 })
  if (!SIGNED_IN[pathname]) throw Object.assign(new Error('not found'), { status: 404 })
  return SIGNED_IN[pathname](d, Object.fromEntries(searchParams), opts?.method === 'POST' ? JSON.parse(opts.body) : null)
}

/** A request of the app: lib/api.ts, as the test puts it in place. */
export async function request(path, opts) {
  const p = here()
  const d = p.device
  if (p.dead) return new Promise(() => {})
  if (d.link === 'down') throw offline()
  const sent = world.clock
  const heard = () => { d.answers++; if (world.clock - sent <= 10_000) d.clockKnown = true }
  if (d.link !== 'slow') {
    const a = JSON.parse(JSON.stringify(answer(d, path, opts)))
    if (d.link === 'deaf') throw offline()
    heard()
    return a
  }
  return new Promise((resolve, reject) => {
    const lose = () => { if (!p.dead) reject(offline()) }
    const arrive = () => {
      // It gets there also when the app that sent it is gone by now.
      let tell
      try {
        const a = JSON.parse(JSON.stringify(answer(d, path, opts)))
        tell = () => resolve(a)
      } catch (e) { tell = () => reject(e instanceof Error ? e : new Error(String(e))) }
      if (p.dead) return
      d.wire.push({ what: 'the answer', p, lose, arrive() {
        if (p.dead) return
        heard()
        tell()
      } })
    }
    d.wire.push({ what: 'the request', p, lose, arrive })
  })
}

// ---------------------------------------------------------------- what a device keeps

// One write of the app that runs, or a step of one. False when it was stopped before this one, or right at it.
function writes() {
  const p = here()
  if (p.dead) return false
  if (p.stopIn === null || p.stopIn-- > 0) return true
  world.kill(p.device)
  return false
}

const nowhere = new Map()
const kept = () => here()?.device.storage ?? nowhere
const storage = {
  getItem: k => kept().get(String(k)) ?? null,
  setItem(k, v) {
    if (here() && !writes()) return
    const d = here()?.device
    const [key, value] = [String(k), String(v)]
    if (d && d.room !== null) {
      const more = value.length - (d.storage.get(key)?.length ?? -key.length)
      if (more > d.room) {
        d.refused.storage++
        throw new DOMException('full', 'QuotaExceededError')
      }
      d.room -= more
    }
    if (world?.fault.save?.(d, key, value)) return
    kept().set(key, value)
  },
  removeItem(k) {
    if (here() && !writes()) return
    const d = here()?.device
    const was = kept().get(String(k))
    if (d && d.room !== null && was !== undefined) d.room += String(k).length + was.length
    kept().delete(String(k))
  },
  clear: () => kept().clear(),
  key: i => [...kept().keys()][i] ?? null,
  get length() { return kept().size },
}

// The phone's files (test/utils/phone-files.ts, which does as Android does). Each step of a write or a move may be
// the one the app is stopped at, and a write that does not fit is refused halfway.
const stepsOf = d => ({
  files: d.files,
  async at(step, path) {
    if (step === 'read' ? here().dead : !writes()) await new Promise(() => {})
    if (step !== 'written' || size(d.files) + (d.files.get('DATA/' + path)?.length ?? 0) <= d.disk) return
    d.refused.files++
    throw new Error('No space left on device')
  },
})
export const Filesystem = Object.fromEntries(['readFile', 'writeFile', 'rename', 'deleteFile'].map(name => [name, o => (here().device.fs ??= phoneFiles(stepsOf(here().device)).Filesystem)[name](o)]))
/** The app's own plugin for whole files (SaveFile.java). */
export const SaveFile = Object.fromEntries(['read', 'write', 'drop'].map(name => [name, o => (here().device.saveFile ??= saveFilePlugin(stepsOf(here().device)))[name](o)]))
/** The phone's secure storage, where the app keeps its token. */
export const SecureStorage = {
  get: async k => here().device.secrets.get(k) ?? null,
  set: async (k, v) => { if (writes()) here().device.secrets.set(k, v) },
  remove: async k => { if (writes()) here().device.secrets.delete(k) },
}

/** Fills a device up, but for `room` characters; null: room enough again. On a phone the disk may be full as well,
    but for `disk` characters. */
export function fill(d, room, disk = Infinity) {
  d.room = room
  d.disk = size(d.files) + disk
}
export const used = d => size(d.storage)

// ---------------------------------------------------------------- the globals the app uses

class WorldDate extends real.Date {
  constructor(...a) {
    if (a.length) super(...a)
    else super(now())
  }
  static now() { return now() }
}

let timerId = 0
function worldTimeout(fn, ms = 0, ...args) {
  const p = here()
  if (!p) return real.setTimeout(fn, ms, ...args)
  const id = ++timerId
  if (!p.dead) p.timers.set(id, { at: world.clock + Math.max(0, ms || 0), run: () => fn(...args) })
  return id
}
function worldClear(id) {
  const p = here()
  if (p && typeof id === 'number') p.timers.delete(id)
  else real.clearTimeout(id)
}

/** Puts the world in place of what the app would find; the answer puts all back. */
export function installWorld() {
  const targets = [window, document]
  const own = targets.map(t => Reflect.get(t, 'addEventListener'))
  targets.forEach((t, i) => {
    t.addEventListener = function (type, fn, ...rest) {
      const p = here()
      if (p) { if (!p.dead) p.listeners.push({ type, fn }) } else own[i].call(t, type, fn, ...rest)
    }
  })
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  let random = randomFrom(1)
  define('localStorage', storage)
  define('Date', WorldDate)
  define('setTimeout', worldTimeout)
  define('clearTimeout', worldClear)
  Math.random = () => (here() ? random() : real.random())
  return {
    /** Every run starts from the same chance ids. */
    fresh() { random = randomFrom(1) },
    restore() {
      targets.forEach(t => { delete t.addEventListener })
      for (const key of ['localStorage', 'Date', 'setTimeout', 'clearTimeout']) define(key, real[key])
      Math.random = real.random
      world = null
    },
  }
}
