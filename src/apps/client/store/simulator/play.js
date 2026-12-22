/* The simulator (docs/design/SYNC_SIMULATOR.md): two devices and an assistant do things in a random order, and at the
   end everything is connected and three things must hold: all sides are the same, every record is as its last edit
   left it, and nothing is gone that nobody deleted.

   A run is a list of steps written out before it starts, so that a seed gives the same run every time, and a list
   that fails can be cut down to the few steps that matter. */
import { EDITS, PROFILE, copyOf, edit, inStep, leave, openApp, routineOrder, shown, signIn, mustSignIn, signedIn, switchUnit, unlike, usable } from './app.js'
import { createHistory } from './history.js'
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
    has.stops && [6, () => ({ do: 'stop', at: rnd(40) })],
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
    return { n, wait: pick([200, 1000, 2000, 5000, 20_000, 20_000, 60_000]), by, ...s }
  }
  return {
    seed,
    other: pick(['browser', 'phone']),
    page: pick([1000, 1000, 2, 5]),
    skew: has.clock ? [pick([0, HOUR, -HOUR]), pick([0, HOUR, -HOUR])] : [0, 0],
    steps: Array.from({ length: 15 + rnd(45) }, (_, i) => step(i + 1)),
  }
}

// ---------------------------------------------------------------- playing it

/** Plays a run, and answers { problems, log }: what is wrong at the end, and what happened. */
export async function play(run, { fault = {}, trace = false } = {}) {
  const w = createWorld({ page: run.page })
  Object.assign(w.fault, fault)
  w.server.writeProfile(PROFILE, w.clock - HOUR)
  const devices = [w.device('phone', { phone: true, skew: run.skew[0] }), w.device('other', { phone: run.other === 'phone', skew: run.skew[1] })]
  const game = { w, devices, log: [], problems: [], history: createHistory(shown(w.server.profile())), order: { ids: routineOrder(PROFILE), sure: true } }
  if (trace) w.trace = text => game.log.push(`       [${(w.clock - START) / 1000} s] ${text}`)
  for (const d of devices) {
    d.unsaved = []
    await start(game, d)
    await inside(d, signIn)
    await w.idle()
    await w.pass(3000)
  }
  game.backup = w.server.snapshot()
  if (!devices.every(d => usable(d.process))) return { problems: [{ kind: 'start', text: 'a device could not sign in' }], log: [] }
  try {
    for (const s of run.steps) await take(game, s)
    await settle(game)
  } catch (e) {
    game.problems.push({ kind: 'crash', text: 'an error: ' + e.message })
  }
  for (const d of devices) w.kill(d)
  return { problems: game.problems, log: game.log }

  function inside(d, run) { return w.inside(d.process, () => run(d.process)) }
}

const said = ms => (ms < 60_000 ? ms / 1000 + ' s' : ms / 60_000 + ' min')

// One step: some time goes by, then something is done, and an app that was stopped by it is opened again.
async function take(game, s) {
  const { w } = game
  await w.pass(s.wait)
  for (const d of game.devices) await reopen(game, d, 'was stopped while it waited, and is opened again')
  const d = w.devices[s.by]
  const refused = d && { ...d.refused }
  const say = text => game.log.push(`${String(s.n).padStart(3)}. after ${said(s.wait)}, ${s.by}: ${text}`)
  const edited = await (d ? STEPS[s.do](game, d, s, say) : (SERVER[s.do] ?? assistant)(game, s, say))
  await w.idle()
  if (!d) return
  // The whole copy is saved with each edit: one that was not refused has all that came before it as well.
  if (edited && !d.process.dead && d.refused.storage === refused.storage) d.unsaved = []
  await reopen(game, d, 'is stopped in the middle of that, and opened again')
}

async function start({ w, problems }, d) {
  const p = w.boot(d)
  await w.inside(p, () => openApp(p))
  await w.idle()
  if (p.app.noStart) problems.push({ kind: 'crash', text: `the app does not start: ${p.app.noStart}` })
}
async function reopen(game, d, text) {
  settleFile(game, d)
  if (!d.process.dead) return
  lose(d)
  game.log.push(`     ${d.name}: ${text}`)
  await start(game, d)
}
// What was not saved when the app went may be there the next time or not.
function lose(d) {
  for (const e of d.unsaved) e.firm = false
  d.unsaved = []
}
// On a phone without room in the browser's storage, the file has it all a moment later, if that has room.
const FILE_WAIT = 1500
function settleFile({ w }, d) {
  if (d.phone && !d.process.dead) d.unsaved = d.unsaved.filter(e => w.clock - e.at < FILE_WAIT || d.refused.files !== e.filesRefused)
}

const describe = (is, was) => {
  const out = []
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [a, b] = [was.get(key), is.get(key)]
    if (a?.t !== b?.t) out.push(b ? `${key} "${b.t}"${b.n === undefined ? '' : ` (${b.n})`}` : `${key} deleted`)
  }
  return out.join(', ')
}

// The edit in the history, from what the screen showed before and after.
function noteEdit(game, by, [was, is], how) {
  const [before, after] = [shown(was, by), shown(is, by)]
  const made = game.history.note(before, after, { at: game.w.clock, by, ...how })
  const [ids, next] = [routineOrder(was), routineOrder(is)]
  const { order } = game
  const upToDate = String(ids) === String(order.ids)
  const moved = ids.length === next.length && String(ids) !== String(next)
  if (moved) game.history.noteMoved(before, { at: game.w.clock, by, timed: how.timed ?? true })
  if (String(ids) !== String(next) || made.some(e => e.t !== undefined && next.some(id => after.get('routine ' + id) && e.t === after.get('routine ' + id).t))) {
    if (upToDate) order.ids = next
    else order.sure = false
  }
  return made
}

const args = (s, now) => ({ name: s.by + ' ' + s.n, n: s.n, kg: s.kg, x: s.x, y: s.y, now })

const STEPS = {
  edit(game, d, s, say) {
    const p = d.process
    if (!usable(p)) return false
    const was = copyOf(p)
    let done = true
    const filesRefused = d.refused.files
    game.w.inside(p, () => edit(p, S => { done = EDITS[s.what](S, args(s, Date.now())) !== false }))
    if (!done) return false
    const is = copyOf(p)
    const made = noteEdit(game, d.name, [was, is], { timed: d.clockKnown })
    for (const e of made) e.filesRefused = filesRefused
    d.unsaved.push(...made)
    if (p.dead) game.order.sure = false
    say(`${s.what}: ${describe(shown(is, d.name), shown(was, d.name)) || routineOrder(is).join(' ')}`)
    return true
  },
  unit(game, d, s, say) {
    const p = d.process
    if (!usable(p)) return false
    const was = copyOf(p)
    const to = was.unit === 'lb' ? 'kg' : 'lb'
    game.w.inside(p, () => switchUnit(p, to, s.convert))
    const is = copyOf(p)
    if (is.unit !== to) return false
    const made = game.history.note(shown(was, d.name), shown(is, d.name), { at: game.w.clock, by: d.name, timed: d.clockKnown, convert: s.convert })
    for (const e of made) e.filesRefused = d.refused.files
    d.unsaved.push(...made)
    say(`switches to ${to}, ${s.convert ? 'converting the numbers' : 'keeping the numbers'}`)
    return true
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
  'back up'(game, _s, say) {
    say('is backed up')
    game.backup = { ...game.w.server.snapshot(), at: game.w.clock }
  },
  // `old`: the backup is from a version that did not note its starts yet.
  'put back'(game, { old }, say) {
    say(`is put back to ${game.backup.at ? 'the last backup' : 'how it was at first'}${old ? ', made by an older version' : ''}`)
    const { server } = game.w
    server.putBack(old ? { ...game.backup, starts: [] } : game.backup)
    game.history.notePutBack([shown(server.profile()), ...game.devices.filter(d => signedIn(d.process)).map(d => shown(copyOf(d.process)))])
    game.order.sure = false
  },
}

// The assistant reads the profile and writes what it changed in it, as an API token's write does.
function assistant(game, s, say) {
  const { server, clock } = game.w
  const was = server.profile()
  const is = clone(was)
  if (['start workout', 'log a set', 'finish workout'].includes(s.what)) return
  if (EDITS[s.what](is, args(s, clock)) === false) return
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
    d.process.stopIn = null
  }
  for (const d of devices) while (d.wire.length) await w.carry(d, 0, false)
  const first = (await calm(game)) ? judge(game) : [{ kind: 'never in step', text: 'the devices do not get in step' }]
  if (!first.length) return
  // What another start of the apps puts right is late, and not lost.
  for (const d of devices) w.kill(d)
  const second = (await calm(game)) ? judge(game) : [{ kind: 'never in step', text: 'the devices do not get in step, also when they are started again' }]
  if (second.length) problems.push(...second)
  else problems.push({ kind: 'late', text: 'until the apps are started again: ' + first.map(p => p.text).join('; ') })
}

// What is wrong now: the three things that have to hold.
function judge({ w, devices, history, order }) {
  const problems = []
  const doc = w.server.profile()
  const [a, b] = devices.map(d => copyOf(d.process))
  const { DEF } = devices[0].process.app
  for (const [x, y, who] of [[a, doc, 'the phone and the server'], [b, doc, 'the other device and the server'], [a, b, 'the phone and the other device']]) {
    const parts = unlike(x, y, DEF)
    if (parts.length) problems.push({ kind: 'not the same', text: `${who} do not have the same ${parts.join(', ')}` })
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

/** The fewest steps of a run that still end in its worst kind of problem, tried for at most `tries` runs. */
async function shorten(run, problems, again, tries = 250) {
  const { kind } = worst(problems)
  let { steps } = run
  let tried = 0
  const fails = async some => (await again({ ...run, steps: some })).problems.some(p => p.kind === kind)
  // Ever smaller pieces of the list are left out, from its end; the smallest are single steps.
  for (let size = Math.ceil(steps.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) {
    for (let from = steps.length - size; from > -size; from -= size) {
      const some = steps.filter((_, i) => i < from || i >= from + size)
      if (some.length === steps.length || ++tried > tries) continue
      if (await fails(some)) steps = some
    }
  }
  return { ...run, steps }
}

/** A failed run in words, short enough to read, and as text to play it again from. `again` plays a run. */
export async function report(run, first, again) {
  const short = await shorten(run, first.problems, again)
  const { problems, log } = await again(short)
  return [
    `Run ${run.seed}: ${first.problems.map(p => p.text).join('; ')}`,
    `The shortest way there (${short.steps.length} of ${run.steps.length} steps; the other device is a ${run.other}, ${run.page} records a page, clocks off by ${run.skew.map(x => x / HOUR).join(' and ')} h):`,
    ...log,
    'Then: ' + problems.map(p => p.text).join('; '),
    `To play it again: pnpm sim:sync --run '${JSON.stringify(short)}'`,
  ].join('\n')
}
