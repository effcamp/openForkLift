/* The simulator (docs/design/SYNC_SIMULATOR.md): two devices and an assistant do things in a random order, and at the
   end everything is connected and three things must hold: all sides are the same, every record is as its last edit
   left it, and nothing is gone that nobody deleted.

   A run is a list of steps written out before it starts, so that a seed gives the same run every time, and a list
   that fails can be cut down to the few steps that matter. */
import { EDITS, PROFILE, converted, copyOf, edit, inStep, leave, openApp, routineOrder, saysUnsaved, shown, signIn, mustSignIn, signedIn, switchUnit, unlike, usable } from './app.js'
import { createHistory, near } from './history.js'
import { newerDevice } from './newer.js'
import { START, createWorld, fill, randomFrom, used } from './world.js'

const HOUR = 3_600_000
const clone = v => JSON.parse(JSON.stringify(v))

// ---------------------------------------------------------------- a run, written out

/** What can go wrong in a run; each run has some of it, so that some are simple and some are not. */
export const TROUBLES = ['units', 'offline', 'slow', 'stops', 'full', 'clock', 'leaving', 'server']

/** The run of a seed: { seed, b: what the second device is, page, skew, steps }. */
export function writeRun(seed) {
  const random = randomFrom(seed)
  const rnd = n => Math.floor(random() * n)
  const pick = list => list[rnd(list.length)]
  const has = Object.fromEntries(TROUBLES.map(t => [t, rnd(5) < 2]))
  const kinds = [
    [30, () => ({ do: 'edit', what: pick(Object.keys(EDITS)), x: rnd(100), y: rnd(100), kg: 40 + 2.5 * rnd(60) })],
    [4, () => ({ do: 'open' })],
    [4, () => ({ do: 'hide' })],
    [3, () => ({ do: 'restart' })],
    has.units && [4, () => ({ do: 'unit', convert: rnd(3) > 0 })],
    has.offline && [8, () => ({ do: 'link', to: pick(['down', 'down', 'deaf', 'up', 'up']) })],
    has.slow && [5, () => ({ do: 'link', to: pick(['slow', 'slow', 'up']) })],
    has.slow && [20, () => ({ do: 'carry', x: rnd(100), lost: !rnd(6) })],
    has.stops && [6, () => ({ do: 'stop', at: rnd(10) })], // a save is three writes: about three in five stop the app
    has.full && [5, () => ({ do: 'full', room: pick([0, 40, 300, 2000]), disk: pick([null, null, 0, 500, 3000]) })],
    has.full && [4, () => ({ do: 'room' })],
    has.clock && [3, () => ({ do: 'clock', skew: pick([0, HOUR, -HOUR, 24 * HOUR, -24 * HOUR, 90_000]) })],
    has.leaving && [4, () => ({ do: 'leave' })],
    has.leaving && [6, () => ({ do: 'sign in' })],
    has.server && [3, () => ({ do: 'back up' })],
    has.server && [2, () => ({ do: 'put back', old: !rnd(4) })],
    has.server && [2, () => ({ do: 'server restart' })],
  ].filter(Boolean)
  const all = kinds.reduce((n, [weight]) => n + weight, 0)
  const step = n => {
    let x = rnd(all)
    const [, make] = kinds.find(([weight]) => (x -= weight) < 0)
    const s = make()
    const by = s.do === 'edit' && !rnd(5) ? 'assistant' : s.do in SERVER ? 'server' : pick(['phone', 'other'])
    const one = { n, wait: pick([200, 1000, 2000, 5000, 20_000, 20_000, 60_000]), by, ...s }
    // Told by the numbers there are, so that the runs without a switch are the same as before there was this.
    return s.do === 'unit' ? { ...one, after: [null, null, null, 'lost', 'stopped'][(seed + n) % 5] } : one
  }
  return {
    seed,
    other: pick(['browser', 'phone']),
    page: pick([1000, 1000, 2, 5]),
    skew: has.clock ? [pick([0, HOUR, -HOUR]), pick([0, HOUR, -HOUR])] : [0, 0],
    steps: Array.from({ length: 15 + rnd(45) }, (_, i) => step(i + 1)),
  }
}

/** The run of a seed, with a third device beside it: it edits, syncs with the one call (sync.exchange,
    newer.js) and has the server switch the unit (sync.switchUnit), one to three times. A run of its own: those of
    `writeRun` stay what they were. */
export function writeRunBeside(seed) {
  const run = writeRun(seed)
  const random = randomFrom(seed + 1_000_000)
  const rnd = n => Math.floor(random() * n)
  const steps = [...run.steps]
  for (let i = rnd(3); i >= 0; i--) steps.splice(rnd(steps.length + 1), 0, { wait: [200, 2000, 20_000][rnd(3)], by: 'server', do: 'switch unit', convert: rnd(3) > 0 })
  const kinds = Object.keys(EDITS).filter(what => !RUNNING.includes(what))
  const link = () => ({ do: 'link', to: ['up', 'up', 'down', 'deaf', 'slow'][rnd(5)] })
  const own = () => (rnd(3) ? { do: 'edit', what: kinds[rnd(kinds.length)], x: rnd(100), y: rnd(100), kg: 40 + 2.5 * rnd(60) } : link())
  for (let i = 6 + rnd(12); i > 0; i--) steps.splice(rnd(steps.length + 1), 0, { wait: [200, 2000, 20_000][rnd(3)], by: 'newer', ...own() })
  return { ...run, newer: true, steps: steps.map((s, i) => ({ ...s, n: i + 1 })) }
}

// ---------------------------------------------------------------- playing it

/** Plays a run, and answers { problems, log, judged }: what is wrong at the end, what happened, and how much could
    be told: records looked at, those with more than one right end (`open`), whether the order was sure, and how
    often the unit was switched. */
export async function play(run, { fault = {}, trace = false } = {}) {
  const w = createWorld({ page: run.page })
  Object.assign(w.fault, fault)
  w.server.writeProfile(PROFILE, w.clock - HOUR)
  const devices = [w.device('phone', { phone: true, skew: run.skew[0] }), w.device('other', { phone: run.other === 'phone', skew: run.skew[1] })]
  const game = { w, devices, log: [], problems: [], switches: 0, switchedTo: { kg: 0, lb: 0 }, history: createHistory(shown(w.server.profile())), order: { ids: routineOrder(PROFILE), sure: true, past: new Set() } }
  w.switchUnit = (d, to, convert, at) => switched(game, d, to, convert, at)
  if (run.newer) game.newer = newerDevice(w)
  if (trace) w.trace = text => game.log.push(`       [${(w.clock - START) / 1000} s] ${text}`)
  for (const d of devices) {
    d.unsaved = []
    await start(game, d)
    await inside(d, signIn)
    await w.idle()
    await w.pass(3000)
  }
  game.newer?.sync()
  game.backup = w.server.snapshot()
  if (!devices.every(d => usable(d.process))) return { problems: [{ kind: 'start', text: 'a device could not sign in' }], log: [] }
  look(game)
  try {
    for (const s of run.steps) await take(game, s)
    await settle(game)
  } catch (e) {
    game.problems.push({ kind: 'crash', text: 'an error: ' + e.message })
  }
  for (const d of devices) w.kill(d)
  return { problems: game.problems, log: game.log, judged: { ...game.history.judged, order: game.order.sure, switches: game.switches } }

  function inside(d, run) { return w.inside(d.process, () => run(d.process)) }
}

const said = ms => (ms < 60_000 ? ms / 1000 + ' s' : ms / 60_000 + ' min')

// One step: some time goes by, then something is done, and an app that was stopped by it is opened again.
async function take(game, s) {
  const { w } = game
  await w.pass(s.wait)
  for (const d of game.devices) {
    await reopen(game, d, 'was stopped while it waited, and is opened again')
    if (!d.backIn || --d.backIn || d.link !== 'down') continue
    game.log.push(`     ${d.name}: has a connection again`)
    d.link = 'up'
    await w.tell(d, 'online')
  }
  const d = w.devices[s.by]
  const say = text => game.log.push(`${String(s.n).padStart(3)}. after ${said(s.wait)}, ${s.by}: ${text}`)
  await (d ? STEPS[s.do](game, d, s, say) : (s.by === 'newer' ? newer : (SERVER[s.do] ?? assistant))(game, s, say))
  await w.idle()
  game.newer?.sync()
  look(game)
  if (!d) return
  saved(d)
  await reopen(game, d, 'is stopped in the middle of that, and opened again')
}

// What each device shows after a step is what it knows of.
function look({ devices, newer: third, history }) {
  for (const d of devices) if (signedIn(d.process)) history.look(d.name, shown(copyOf(d.process)))
  if (third) history.look('newer', shown(third.doc()))
}

async function start({ w, problems }, d) {
  const p = w.boot(d)
  const at = { open: false }
  void w.inside(p, () => openApp(p)).catch(e => { p.app = { noStart: e.message } }).finally(() => { at.open = true })
  do await w.idle()
  while (!at.open && !p.dead)
  if (p.app.noStart) problems.push({ kind: 'crash', text: `the app does not start: ${p.app.noStart}` })
}
async function reopen(game, d, text) {
  saved(d)
  if (!d.process.dead) return
  lose(game, d)
  game.log.push(`     ${d.name}: ${text}`)
  await start(game, d)
}
// What was not saved when the app went may be there the next time or not.
function lose(game, d) {
  for (const e of d.unsaved) e.firm = false
  if (d.unsaved.some(e => e.order)) game.order.sure = false
  d.unsaved = []
}
// An edit is saved unless the app says it is not, and it may say so only when a write was refused.
function saved(d) {
  if (d.process.dead || (saysUnsaved(d.process) && refusals(d) !== d.savedAt)) return
  d.unsaved = []
  d.savedAt = refusals(d)
}
const refusals = d => d.refused.storage + d.refused.files

const describe = (is, was) => {
  const out = []
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [a, b] = [was.get(key), is.get(key)]
    if (a?.t !== b?.t) out.push(b ? `${key} "${b.t}"${b.n === undefined ? '' : ` (${b.n})`}` : `${key} deleted`)
  }
  return out.join(', ')
}

// What a button did in the app, against what it is for: that is worked out here, on a copy.
function compare(game, s, should, is) {
  for (const key of new Set([...should.keys(), ...is.keys()])) {
    const [a, b] = [should.get(key), is.get(key)]
    if (a?.t === b?.t && (a?.n === undefined ? b?.n === undefined : near(a.n, b.n))) continue
    const say = r => (r ? `"${r.t}"${r.n === undefined ? '' : ` (${r.n})`}` : 'not there')
    game.problems.push({ kind: b || !a ? 'edit lost' : 'gone', text: `step ${s.n} (${s.what ?? 'unit switch'}) left ${key} ${say(b)} on the screen, and should leave ${say(a)}` })
  }
}

// The edit in the history, from what the screen showed before and what it should show after.
function noteEdit(game, by, [was, is], how) {
  const [before, after] = [shown(was, by), shown(is, by)]
  const made = game.history.note(before, after, { at: game.w.clock, by, ...how })
  const [ids, next] = [routineOrder(was), routineOrder(is)]
  const { order } = game
  const upToDate = String(ids) === String(order.ids)
  if (String(ids) !== String(next) || made.some(e => e.t !== undefined && next.some(id => after.get('routine ' + id) && e.t === after.get('routine ' + id).t))) {
    // The same order as before may be the one from before, with other places, and it is those that are weighed.
    if (!upToDate || (order.past.has(String(ids)) && by !== order.by)) order.sure = false
    if (upToDate) Object.assign(order, { ids: next, by })
    if (String(ids) !== String(next)) order.past.add(String(ids))
  }
  return made
}

const args = (s, now) => ({ name: s.by + ' ' + s.n, n: s.n, kg: s.kg, x: s.x, y: s.y, now })

// What the screen shows after a unit switch was asked for, and what the app says of it. `was`: the copy before; `link`: the
// connection it had; `ready`: a good one, with nothing on its way; `there`: how often the server had switched to
// that unit by then (to the other one it may switch as well: a put back server is told of the last switch it lost).
function judgeSwitch(game, d, s, { was, to, link, ready, there }) {
  const { w, problems } = game
  const p = d.process
  const { switched } = p.app
  const wrong = text => problems.push({ kind: 'unit', text: `step ${s.n} (unit switch) ${text}` })
  if (['down', 'deaf'].includes(link)) compare(game, { ...s, what: 'unit switch without a connection' }, shown(was, d.name), shown(copyOf(p), d.name))
  if (ready && !s.after && switched !== 'done') wrong(`was not done, with a connection: ${switched}`)
  if (switched === 'done' && (copyOf(p).unit !== to || w.server.profile().unit !== to)) wrong(`is said to be done, and left ${copyOf(p).unit}, and ${w.server.profile().unit} on the server`)
  if (['offline', 'refused'].includes(switched) && game.switchedTo[to] !== there) wrong(`is said not to be done (${switched}), and the server did it`)
}

const STEPS = {
  edit(game, d, s, say) {
    const p = d.process
    if (!usable(p)) return
    const was = copyOf(p)
    const should = clone(was)
    const done = game.w.inside(p, () => {
      const does = EDITS[s.what](should, args(s, Date.now())) !== false
      edit(p, S => {
        EDITS[s.what](S, args(s, Date.now()))
        game.w.fault.edit?.(S)
      })
      return does
    })
    const is = copyOf(p)
    if (!p.dead) {
      compare(game, s, shown(should, d.name), shown(is, d.name))
      if (String(routineOrder(should)) !== String(routineOrder(is))) game.problems.push({ kind: 'order', text: `step ${s.n} (${s.what}) left the routines in the order ${routineOrder(is).join(' ')}, and should leave ${routineOrder(should).join(' ')}` })
    }
    if (!done) return
    const made = noteEdit(game, d.name, [was, should], { timed: d.clockKnown })
    d.unsaved.push(...made, { order: String(routineOrder(was)) !== String(routineOrder(should)) })
    say(`${s.what}: ${describe(shown(should, d.name), shown(was, d.name)) || routineOrder(should).join(' ')}`)
  },
  // The server switches, and this device follows. Without a connection nothing happens.
  async unit(game, d, s, say) {
    const p = d.process
    if (!usable(p)) return
    const { w } = game
    const was = copyOf(p)
    const to = was.unit === 'lb' ? 'kg' : 'lb'
    const there = game.switchedTo[to]
    const { link } = d
    const ready = link === 'up' && !d.wire.length
    say(`asks for ${to}, ${s.convert ? 'converting the numbers' : 'keeping the numbers'}${s.after ? `; ${s.after === 'lost' ? 'the connection goes' : 'the app is stopped'} once the server has done it` : ''}`)
    d.afterSwitch = s.after ?? null
    w.inside(p, () => switchUnit(p, to, s.convert))
    compare(game, { ...s, what: 'unit switch, before the server did it' }, shown(was, d.name), shown(copyOf(p), d.name))
    await w.idle()
    // One the server is still to get may go wrong as well, but not a later one.
    if (d.link !== 'slow') d.afterSwitch = null
    if (!p.dead) judgeSwitch(game, d, s, { was, to, link, ready, there })
  },
  async open({ w }, d, _s, say) {
    say('is looked at again')
    await w.tell(d, 'visibilitychange')
  },
  async hide({ w }, d, _s, say) {
    say('is put away')
    await w.tell(d, 'pagehide')
  },
  restart({ w }, d, _s, say) {
    say('is closed')
    w.kill(d)
  },
  async link({ w }, d, { to }, say) {
    if (d.link === to) return
    d.link = to
    d.backIn = 0
    say({ up: 'has a connection', down: 'has no connection', deaf: 'sends, but gets no answer', slow: 'has a slow connection' }[to])
    if (to === 'up') await w.tell(d, 'online')
  },
  async carry({ w }, d, s, say) {
    if (!d.wire.length) return
    const i = s.x % d.wire.length
    say(`${d.wire[i].what} number ${i + 1} on its way ${s.lost ? 'is lost' : 'arrives'}`)
    await w.carry(d, i, s.lost)
  },
  stop({ w }, d, s, say) {
    say(`will be stopped at write ${s.at + 1} from now`)
    w.stopIn(d, s.at)
  },
  full(_game, d, s, say) {
    fill(d, s.room, d.phone && s.disk !== null ? s.disk : Infinity)
    say(`has room for ${s.room} characters more${d.phone && s.disk !== null ? `, and ${s.disk} in files` : ''} (${used(d)} used)`)
  },
  room(_game, d, _s, say) {
    if (d.room === null && d.disk === Infinity) return
    fill(d, null)
    say('has room again')
  },
  clock(_game, d, s, say) {
    if (d.skew === s.skew) return
    d.skew = s.skew
    d.clockKnown = false
    say(`its clock is set ${s.skew ? said(Math.abs(s.skew)) + (s.skew > 0 ? ' ahead' : ' behind') : 'right'}`)
  },
  async leave({ w }, d, _s, say) {
    if (!usable(d.process)) return
    say('signs out')
    w.inside(d.process, () => leave(d.process))
    await w.idle()
  },
  async 'sign in'({ w }, d, _s, say) {
    if (!mustSignIn(d.process)) return
    say('signs in')
    w.inside(d.process, () => signIn(d.process))
    await w.idle()
  },
}

// What happens to the server itself.
const SERVER = {
  'server restart'({ w }, _s, say) {
    say('is started again')
    w.server.noteStart()
  },
  'switch unit'(game, { convert }, say) {
    const to = game.w.server.profile().unit === 'lb' ? 'kg' : 'lb'
    say(`is asked for ${to}, ${convert ? 'converting the numbers' : 'keeping the numbers'}`)
    switched(game, { name: 'newer device' }, to, convert)
  },
  'back up'(game, _s, say) {
    say('is backed up')
    game.backup = { ...game.w.server.snapshot(), at: game.w.clock }
  },
  // `old`: the backup is from a version that did not note its starts yet.
  'put back'(game, { old }, say) {
    say(`is put back to ${game.backup.at ? 'the last backup' : 'how it was at first'}${old ? ', made by an older version' : ''}`)
    const { server } = game.w
    const was = shown(server.profile())
    server.putBack(old ? { ...game.backup, starts: [] } : game.backup)
    const there = game.devices.filter(d => signedIn(d.process))
    const copies = list => list.map(d => [d.name, shown(copyOf(d.process))]).concat(game.newer ? [['newer', shown(game.newer.doc())]] : [])
    // What a device could not save is gone if the app stops before it has sent it back. One that is signing out was told
    // that the server has it all, and lets go of its copy.
    const sure = there.filter(d => !saysUnsaved(d.process) && !d.process.app.leaving)
    game.history.notePutBack(was, shown(server.profile()), copies(there).map(([, shows]) => shows), { at: game.backup.at ?? -Infinity, saved: copies(sure), byTime: !!game.newer })
    game.order.sure = false
  },
}

// The server switches the unit for an app that asked, now: what that has to do to its numbers is worked out here.
function switched(game, d, to, convert, madeAt) {
  const { server, clock } = game.w
  const was = server.profile()
  const from = was.unit ?? 'kg'
  const answer = server.switchUnit(to, convert, madeAt)
  // One asked for again after a later switch (a device that heard of the one before it as the server was put back) does nothing.
  if (from === to || server.profile().unit !== to) return answer
  game.switches++
  game.switchedTo[to]++
  const is = shown(server.profile())
  const should = new Map([...shown(was)].map(([key, r]) => [key, r.n !== undefined && convert ? { ...r, n: converted(r.n, from, to) } : r]))
  should.set('unit', { ...is.get('unit'), t: to })
  compare(game, { n: 0, what: 'unit switch' }, should, is)
  game.history.note(shown(was), should, { at: clock, by: 'server', timed: true, convert })
  game.log.push(`     server: switches to ${to} for the ${d.name}`)
  return answer
}

// Where its code runs: with the chance ids and the clock of the run, as an app's does.
const ASSISTANT = { device: { name: 'assistant', skew: 0 }, dead: false }

// What only the device it runs on knows of.
const RUNNING = ['start workout', 'log a set', 'finish workout']

// The third device (newer.js).
function newer(game, s, say) {
  const d = game.newer
  if (s.do === 'link') {
    d.link = s.to
    say({ up: 'has a connection', down: 'has no connection', deaf: 'sends, but gets no answer', slow: 'has a slow connection' }[s.to])
    return
  }
  const was = d.doc()
  if (!game.w.inside(ASSISTANT, () => d.edit(S => EDITS[s.what](S, args(s, game.w.clock))))) return
  const is = d.doc()
  noteEdit(game, 'newer', [was, is], { timed: true })
  say(`${s.what}: ${describe(shown(is), shown(was)) || routineOrder(is).join(' ')}`)
}

// The assistant reads the profile and writes what it changed in it, as an API token's write does.
function assistant(game, s, say) {
  const { server, clock } = game.w
  const was = server.profile()
  const is = clone(was)
  if (RUNNING.includes(s.what)) return
  if (game.w.inside(ASSISTANT, () => EDITS[s.what](is, args(s, clock))) === false) return
  server.writeDiff(was, is, clock)
  noteEdit(game, 'assistant', [was, is], {})
  say(`${s.what}: ${describe(shown(is), shown(was)) || routineOrder(is).join(' ')}`)
}

// ---------------------------------------------------------------- the end

// Until both devices have asked the server and say that all is sent, and nothing moves on the server any more. False: that does not come.
async function calm(game) {
  const { w, devices } = game
  let still = 0
  for (let i = 0; i < 30 && still < 2; i++) {
    const was = w.server.cursor()
    const heard = devices.map(d => d.answers)
    for (const d of devices) {
      await reopen(game, d, 'is opened again')
      if (mustSignIn(d.process)) { w.inside(d.process, () => signIn(d.process)); await w.idle() }
      await w.tell(d, 'visibilitychange')
      await w.pass(5000)
    }
    game.newer?.sync()
    still = w.server.cursor() === was && devices.every((d, n) => d.answers > heard[n] && usable(d.process) && w.inside(d.process, () => inStep(d.process))) ? still + 1 : 0
  }
  return still === 2
}

// Room, a connection and time for everything, until nothing moves any more. Then what is wrong.
async function settle(game) {
  const { w, devices, problems } = game
  for (const d of devices) {
    fill(d, null)
    d.link = 'up'
    d.afterSwitch = null
    d.process.stopIn = null
  }
  if (game.newer) game.newer.link = 'up'
  for (const d of devices) while (d.wire.length) await w.carry(d, 0, false)
  const first = (await calm(game)) ? judge(game) : [{ kind: 'never in step', text: 'the devices do not get in step' }]
  // Once more after another start of the apps: from what they had saved. What that puts right is late, and not lost.
  for (const d of devices) w.kill(d)
  const second = (await calm(game)) ? judge(game) : [{ kind: 'never in step', text: 'the devices do not get in step, also when they are started again' }]
  if (second.length) problems.push(...second)
  else if (first.length) problems.push({ kind: 'late', was: [...new Set(first.map(p => p.kind))], text: 'until the apps are started again: ' + first.map(p => p.text).join('; ') })
}

// What is wrong now: the three things that have to hold.
function judge({ w, devices, history, order, newer: third }) {
  const problems = []
  const doc = w.server.profile()
  const [a, b] = devices.map(d => copyOf(d.process))
  const { DEF } = devices[0].process.app
  for (const [x, y, who] of [[a, doc, 'the phone and the server'], [b, doc, 'the other device and the server'], [a, b, 'the phone and the other device']]) {
    const parts = unlike(x, y, DEF)
    if (parts.length) problems.push({ kind: 'not the same', text: `${who} do not have the same ${parts.join(', ')}` })
  }
  if (third) {
    const parts = unlike(third.doc(), doc, DEF)
    if (parts.length || !third.inStep()) problems.push({ kind: 'not the same', text: `the newer device and the server do not have the same ${parts.join(', ')}` })
  }
  const running = 'running workout'
  problems.push(...history.wrong(shown(doc), { skip: key => key.startsWith(running) }))
  for (const d of devices) problems.push(...history.wrong(shown(copyOf(d.process), d.name), { skip: key => key !== `${running} of the ${d.name}` && key.startsWith(running) })
    .filter(p => !problems.some(q => q.text === p.text)))
  if (order.sure && !problems.length && String(routineOrder(doc)) !== String(order.ids))
    problems.push({ kind: 'order', text: `the routines are in the order ${routineOrder(doc).join(' ')}, and should be ${order.ids.join(' ')}` })
  return problems
}

// ---------------------------------------------------------------- a run that fails

/** The kinds of problem, the worst first. `gone`: a record that nobody deleted, a workout for one; `late`: all is well
    after another start of the apps, and not before. */
export const KINDS = ['start', 'crash', 'gone', 'came back', 'edit lost', 'unit', 'weight', 'never in step', 'not the same', 'order', 'late']
export const worst = problems => problems.toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))[0]

/** The fewest steps of a run that still end in its worst kind of problem, and by the same cause (`causeOf`: a known
    one or none), as far as `ms` of trying gets. */
async function shorten(run, problems, again, causeOf, ms) {
  const { kind } = worst(problems)
  const until = performance.now() + ms
  let { steps } = run
  const cause = await causeOf(run, problems)
  async function fails(some) {
    const shorter = { ...run, steps: some }
    const got = (await again(shorter)).problems
    return got.some(p => p.kind === kind) && (await causeOf(shorter, got)) === cause
  }
  // Ever smaller pieces of the list are left out, from its end; the smallest are single steps.
  for (let size = Math.ceil(steps.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) {
    for (let from = steps.length - size; from > -size; from -= size) {
      const some = steps.filter((_, i) => i < from || i >= from + size)
      if (some.length === steps.length || performance.now() > until) continue
      if (await fails(some)) steps = some
    }
  }
  return { ...run, steps }
}

/** A failed run in words, short enough to read, and as text to play it again from. `again` plays a run,
    `causeOf` says which known cause its problems have. */
export async function report(run, first, { again, causeOf, ms = 60_000 }) {
  const short = await shorten(run, first.problems, again, causeOf, ms)
  const { problems, log } = await again(short)
  return [
    `Run ${run.seed}: ${first.problems.map(p => p.text).join('; ')}`,
    `The shortest way there (${short.steps.length} of ${run.steps.length} steps; the other device is a ${run.other}, ${run.page} records a page, clocks off by ${run.skew.map(x => x / HOUR).join(' and ')} h):`,
    ...log,
    'Then: ' + problems.map(p => p.text).join('; '),
    `To play it again: pnpm sim:sync --run '${JSON.stringify(short)}'`,
  ].join('\n')
}
