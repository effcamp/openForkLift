/* The simulator (docs/design/SYNC_SIMULATOR.md): two devices and an assistant do things in a random order, and at the
   end everything is connected and three things must hold: all sides are the same, every record is as its last edit
   left it, and nothing is gone that nobody deleted.

   A run is a list of steps written out before it starts, so that a seed gives the same run every time, and a list
   that fails can be cut down to the few steps that matter. */
import { EDITS, PROFILE, answerIt, asOther, asideOn, asked, converted, copyOf, discard, edit, exportFile, importFile, inStep, keptOn, leave, openApp, resetAll, routineOrder, saysUnsaved, shown, signIn, mustSignIn, signedIn, switchUnit, unlike, usable } from './app.js'
import { added, imported, shownIn, untrue, wiped } from './backups.js'
import { createHistory, near } from './history.js'
import { newerDevice } from './newer.js'
import { OTHER, START, createWorld, fill, randomFrom, used } from './world.js'
import { localTZ } from '@forklift/core/format'
import { readingsOf } from '@forklift/core/weigh-ins'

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

/** Files that are there from the start: a backup in each unit, with some of what the profile has, otherwise, and something of
    its own. `import` takes one of these, or one that was exported before in the same run. */
const FILES = [['kg', 1], ['lb', 2]].map(([unit, i]) => {
  const [a, b] = [`file ${i} a`, `file ${i} b`]
  const set = w => [{ id: 'bench', sets: [{ w: unit === 'lb' ? 2 * w : w, r: 5, done: true }] }]
  return JSON.stringify({
    ...PROFILE, unit, restSec: 100 + i,
    workouts: [{ ...PROFILE.workouts[0], entries: set(70), note: a }, { ...PROFILE.workouts[1], entries: set(80), id: 'w-' + b, note: b }],
    routines: [{ id: 'r-' + b, name: b, ex: [{ id: 'bench', sets: 3, reps: 5, weight: unit === 'lb' ? 120 : 60 }] }, { ...PROFILE.routines[1], name: a, ex: [{ id: 'bench', sets: 3, reps: 5, weight: unit === 'lb' ? 110 : 55 }] }],
    bodyweight: [{ d: '2026-12-02', w: unit === 'lb' ? 180 : 82, t: 2, ins: [{ id: 'f', at: `00:1${i}`, w: unit === 'lb' ? 180 : 82, t: 2 }] }],
    exNotes: { squat: a },
  })
})
/** What a phone may have been left as by an earlier version (store/old-saves). */
export const OLD = { releases: ['v0.65.1', 'v0.69.0', 'v0.71.4-weigh-ins'], states: ['waiting', 'stoppedWriting', 'stoppedMoving', 'signedOut'] }
// That of v0.71.4 is about its weigh-ins, and was left in two of the states.
const leftIn = ({ release, state }) => (release === 'v0.71.4-weigh-ins' && state !== 'signedOut' ? 'waiting' : state)

/** The run of a seed, in which backups are made and imported, everything is reset, and people sign in in every way there is. In
    three of ten the phone starts with the save of an earlier version, and in three of ten one of the devices was used without an
    account until then. Again a run of its own. */
export function writeRunWithBackups(seed) {
  const run = writeRun(seed)
  const random = randomFrom(seed + 2_000_000)
  const rnd = n => Math.floor(random() * n)
  const pick = list => list[rnd(list.length)]
  const steps = [...run.steps]
  const some = (n, make) => { for (; n > 0; n--) steps.splice(rnd(steps.length + 1), 0, { wait: pick([200, 2000, 20_000, 60_000]), by: pick(['phone', 'other']), ...make() }) }
  // `later`: the question stays open until this device does the next thing.
  some(rnd(3), () => ({ do: 'export' }))
  some(rnd(3), () => ({ do: 'import', x: rnd(100), answer: pick(['replace', 'merge']), later: !rnd(3) }))
  some(rnd(5) < 2 ? 1 + rnd(2) : 0, () => ({ do: 'reset' }))
  some(rnd(5) < 2 ? 1 + rnd(2) : 0, () => ({ do: 'session ends' }))
  some(rnd(5) < 2 ? 1 + rnd(3) : 0, () => ({ do: 'sign in' }))
  some(rnd(5) < 1 ? 1 : 0, () => ({ do: 'other account' }))
  const before = rnd(10)
  const kinds = Object.keys(EDITS).filter(what => !RUNNING.includes(what))
  // `stop`: the app is stopped at that write after the answer.
  const anOld = old => ({ ...old, state: leftIn(old) })
  const alone = () => ({ by: pick(['phone', 'other']), answer: pick(['add', 'keep']), later: !rnd(3), edits: Array.from({ length: 2 + rnd(5) }, () => ({ what: pick(kinds), x: rnd(100), y: rnd(100), kg: 40 + 2.5 * rnd(60) })), lb: !rnd(3), stop: rnd(2) ? rnd(12) : null })
  return {
    ...run,
    backups: true,
    steps: steps.map((s, i) => ({ ...s, n: i + 1 })),
    ...(before < 3 ? { old: anOld({ release: pick(OLD.releases), state: pick(OLD.states), got: !rnd(2), link: pick(['up', 'down']) }) } : {}),
    ...(before > 6 ? { guest: alone() } : {}),
  }
}

// ---------------------------------------------------------------- playing it

/** Plays a run, and answers { problems, log, judged }: what is wrong at the end, what happened, and how much could
    be told: records looked at, those with more than one right end (`open`), whether the order was sure, and how
    often the unit was switched. */
export async function play(run, { fault = {}, trace = false } = {}) {
  const w = createWorld({ page: run.page })
  Object.assign(w.fault, fault)
  const save = run.old && (await import(`../old-saves/${run.old.release}.json`)).default
  if (save) {
    w.clock = save.phones[run.old.state].clock + 60_000
    w.server.update(save.before)
  } else w.server.writeDiff({}, PROFILE, w.clock - HOUR)
  const devices = [w.device('phone', { phone: true, skew: run.skew[0] }), w.device('other', { phone: run.other === 'phone', skew: run.skew[1] })]
  const game = { w, devices, log: [], problems: [], switches: 0, switchedTo: { kg: 0, lb: 0 }, history: createHistory(shown(w.server.profile())), order: { ids: routineOrder(w.server.profile()), sure: true, past: new Set() }, files: [...FILES] }
  w.switchUnit = (d, to, convert, at) => switched(game, d, to, convert, at)
  if (run.newer) game.newer = newerDevice(w)
  if (trace) w.trace = text => game.log.push(`       [${(w.clock - START) / 1000} s] ${text}`)
  await begin(game, run, save)
  game.newer?.sync()
  game.backup = w.server.snapshot()
  // One that starts from an old save may have no connection.
  if (!devices.every(d => usable(d.process) || asked(d.process) || (save && d === devices[0]))) return { problems: [{ kind: 'start', text: 'a device could not sign in' }], log: [] }
  look(game)
  try {
    for (const s of run.steps) await take(game, s)
    await settle(game)
  } catch (e) {
    game.problems.push({ kind: 'crash', text: 'an error: ' + e.message })
  }
  for (const d of devices) w.kill(d)
  return { problems: game.problems, log: game.log, judged: { ...game.history.judged, order: game.order.sure, switches: game.switches } }
}

// Every device is opened and signed in, on what the run says was on it before.
async function begin(game, run, save) {
  const { w, devices } = game
  if (run.backups) {
    w.other.writeDiff({}, OTHERS, w.clock - HOUR)
    for (const d of devices) Object.assign(d, { backups: true, answer: 'add' })
  }
  if (save) leftBy(game, devices[0], save, run)
  for (const d of devices) {
    d.unsaved = []
    await start(game, d)
    if (run.guest && w.devices[run.guest.by] === d) useWithoutAccount(game, d, run.guest)
    if (d !== devices[0] || !save || run.old.state === 'signedOut') w.inside(d.process, () => signIn(d.process))
    await w.idle()
    await w.pass(3000)
    if (d.answer && !run.guest?.later) await answerQuestion(game, d)
  }
}

// The profile of the other account: nothing of it may get into this one, nor the other way round. It has the time zone: a
// start of the app puts that in where it is missing.
const OTHERS = { ...PROFILE, tz: localTZ(), restSec: 777, workouts: PROFILE.workouts.map(one => ({ ...one, note: 'not mine' })), routines: PROFILE.routines.map(one => ({ ...one, name: 'not mine' })), exNotes: { bench: 'not mine' } }

// The phone as an earlier version left it. What waited on it was edited there, whether or not the server had some of it.
function leftBy(game, d, { server, phones }, { old, skew }) {
  const { w } = game
  const was = w.server.profile()
  for (const [name, all] of Object.entries(phones[old.state])) if (name !== 'clock') for (const [k, v] of Object.entries(all)) d[name].set(k, v)
  // Signed out, all of it is in the copy that was kept.
  const is = JSON.parse(phones.waiting.files['DATA/forklift-save.json']).S
  if (old.got) w.server.update(server)
  // What the server had got of it was an edit of its own: one it is put back to, once nobody has the later ones any more.
  const got = w.server.profile()
  noteEdit(game, d.name, [was, got], { at: w.clock - 100_000, timed: true })
  const how = { at: w.clock - 90_000, timed: true }
  noteEdit(game, d.name, [got, withBack(got, is)], how)
  noteEdit(game, d.name, [withBack(got, is), is], { ...how, firm: false })
  game.history.put(editedWithDay(shown(got), shown(is)), { was: {}, is: {} }, { ...how, by: d.name })
  d.session = old.state !== 'signedOut'
  d.link = old.state === 'signedOut' ? 'up' : old.link
  d.clockKnown = !skew[0]
  game.log.push(`     phone: has the save of ${old.release} (${old.state}), with edits that ${old.got ? 'some of the server has' : 'the server has not'}${d.link === 'down' ? ', and no connection' : ''}`)
}

// Up to v0.71 a day of weigh-ins was one record, and the app no longer asks the server which readings a deleted one had
// (store/profile/before.ts). So one that went with its day may be back, unless the day itself noted it as deleted.
function withBack(got, is) {
  const days = new Map((is.bodyweight ?? []).map(b => [b.d, { ...b, ins: readingsOf(b) }]))
  for (const { d, ins } of got.bodyweight) {
    const here = days.get(d) ?? { d, ins: [] }
    const back = ins.filter(r => !here.gone?.[r.id.slice(d.length + 1)] && !here.ins.some(one => one.id === r.id))
    const all = [...here.ins, ...back].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
    days.set(d, { ...here, w: all[0].w, ins: all })
  }
  return { ...is, bodyweight: [...days.values()] }
}
// And an edit of one reading was one of all that its day still had.
function editedWithDay(was, is) {
  const dayOf = key => /^weigh-in ([\d-]+)\./.exec(key)?.[1]
  const changed = new Set([...was.keys(), ...is.keys()].filter(key => was.get(key)?.t !== is.get(key)?.t || was.get(key)?.n !== is.get(key)?.n).map(dayOf))
  return [...is].filter(([key, r]) => dayOf(key) && changed.has(dayOf(key)) && r.t === was.get(key)?.t).map(([key, r]) => ({ key, was: was.get(key), is: r, firm: true }))
}

// Before anybody signs in here. What of it counts, the question at the sign-in decides.
function useWithoutAccount(game, d, { answer, edits, lb, stop }) {
  Object.assign(d, { answer, stopAnswer: stop ?? null })
  const p = d.process
  if (lb) game.w.inside(p, () => edit(p, S => { S.unit = 'lb' }))
  game.w.inside(p, () => edits.forEach(({ what, ...s }, i) => edit(p, S => { EDITS[what](S, args({ ...s, by: d.name + ' alone', n: 1100 + i }, Date.now())) })))
  game.log.push(`     ${d.name}: was used without an account${lb ? ', in lb' : ''}: ${describe(shown(copyOf(p)), new Map())}`)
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
  for (const d of game.devices) noticed(game, d)
  if (w.devices[s.by]) await answerQuestion(game, w.devices[s.by])
  const d = w.devices[s.by]
  const say = text => game.log.push(`${String(s.n).padStart(3)}. after ${said(s.wait)}, ${s.by}: ${text}`)
  await (d ? STEPS[s.do](game, d, s, say) : (s.by === 'newer' ? newer : (SERVER[s.do] ?? assistant))(game, s, say))
  await w.idle()
  game.newer?.sync()
  heardOf(game)
  look(game)
  for (const one of game.devices) noticed(game, one)
  if (!d) return
  saved(d)
  await reopen(game, d, 'is stopped in the middle of that, and opened again')
}

// Until the server is heard after a reset, the device cannot tell what was made elsewhere after it from what was there before
// where one of the two clocks was changed. Of that it may take any.
function heardOf({ devices, history, w }) {
  for (const d of devices) {
    if (!d.resetAt || !d.clockKnown || d.answers === d.resetAt.answers || d.link !== 'up' || d.wire.length || !signedIn(d.process)) continue
    const { at, fresh, timed } = d.resetAt
    d.resetAt = null
    const edits = history.editedSince(at, d.name, { unsure: timed }).map(key => ({ key, was: undefined, is: fresh.get(key), firm: false }))
    history.put(edits, { was: {}, is: {} }, { at: w.clock, by: d.name, timed: true })
  }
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
  const full = saysUnsaved(d.process)
  lose(game, d)
  game.log.push(`     ${d.name}: ${text}`)
  await start(game, d)
  // What came back from the server later on is news to it, also what it once made itself.
  if (full && !d.process.app.noStart && signedIn(d.process)) game.history.forget(d.name, shown(copyOf(d.process), d.name))
}
// What was not saved when the app went may be there the next time or not.
function lose(game, d) {
  for (const e of d.unsaved) e.firm = false
  if (d.unsaved.some(e => e.order)) game.order.sure = false
  d.unsaved = []
  // Nor what it had heard of the server's time.
  if (d.skewSaved !== d.skew) d.clockKnown = false
}
// An edit is saved unless the app says it is not, and it may say so only when a write was refused.
function saved(d) {
  if (d.process.dead || (saysUnsaved(d.process) && refusals(d) !== d.savedAt)) return
  d.unsaved = []
  d.savedAt = refusals(d)
  if (d.clockKnown) d.skewSaved = d.skew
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

// ---------------------------------------------------------------- backups, resets and sign-ins (backups.js has the rules)

const wrongIn = (game, what, wrong) => game.problems.push(...wrong.map(p => ({ ...p, text: `${what} ${p.text}` })))
const byServer = (game, unit) => shownIn(game.w.server.profile(), unit)

// The question of an import has come: what the server has now is what it was asked about.
function noticed(game, d) {
  const { importing: q, process: p } = d
  if (!q || q.server) return
  if (p !== q.p || (!p.app.question && !p.app.reading)) { d.importing = null; return } // the app was closed, or could not read it
  if (!p.app.question) return
  q.server = game.w.server.profile()
  q.asAsked = copyOf(p)
  if (q.read !== 'yes') return
  const [backup, here, there] = [q.backup, copyOf(p), q.server].map(S => shownIn(S, 'kg'))
  const ids = q.server.workouts.map(x => x.id)
  wrongIn(game, `the question of an import on the ${d.name}`, untrue(game.w.fault.says?.() ?? p.app.question.says, { backup, here, asked: there, twice: ids.length - new Set(ids).size }))
}

// The question at a sign-in.
async function answerSignIn(game, d, { was, how, say, answer }) {
  const { w } = game
  const p = d.process
  say(`answers "${d.answer === 'add' ? 'Add them' : 'Keep profile as is'}"`)
  const profile = w.server.profile()
  const unit = profile.unit ?? 'kg'
  const [here, server] = [shownIn(was, unit), byServer(game, unit)]
  let put = []
  if (d.answer === 'add') {
    // It goes into the profile as that is: the switches it has been through are none of this copy's.
    put = game.history.put(added({ here, server }), { was: shown(profile).get('unit'), is: shown(profile).get('unit') }, how)
    d.unsaved.push(...put)
    if (routineOrder(was).length) game.order.sure = false
  } else d.keeps = shown(was)
  const { stopAnswer } = d
  d.stopAnswer = null
  if (stopAnswer != null) w.stopIn(d, stopAnswer)
  w.inside(p, () => answerIt(p, answer))
  await w.idle()
  if (stopAnswer == null) return
  if (!p.dead) await w.pass(3000)
  p.stopIn = null
  if (!p.dead) return
  await reopen(game, d, 'is stopped in the middle of that, and opened again')
  await w.pass(3000)
  // The answer and what follows from it are saved as one: it asks again, or is through with it.
  if (asked(d.process)) await answerQuestion(game, d)
  else if (usable(d.process)) for (const e of put) e.firm = true
}

// Somebody answers what the app asks, an import or a sign-in.
async function answerQuestion(game, d) {
  const p = d.process
  if (p.dead || !asked(p)) return
  const { w } = game
  const was = copyOf(p)
  const how = { at: w.clock, by: d.name, timed: d.clockKnown }
  const faulty = w.fault.answer ?? (a => a)
  const say = text => game.log.push(`     ${d.name}: ${text}`)
  if (p.app.question.add) return answerSignIn(game, d, { was, how, say, answer: faulty(d.answer) })
  const q = d.importing
  d.importing = null
  // It came late: this device was signed out meanwhile, or is on its way.
  if (!signedIn(p) || p.app.away) { p.app.question = null; return }
  const now = w.server.profile()
  const answer = w.inside(p, () => {
    const { question } = p.app
    const answer = question[q.answer] ? q.answer : 'replace'
    answerIt(p, faulty(answer))
    return answer
  })
  const is = copyOf(p)
  const unit = is.unit ?? 'kg'
  const [backup, here, asAsked, first, there, after] = [q.backup, was, q.asAsked, q.first, q.server, is].map(S => shownIn(S, unit, d.name))
  const { edits, wrong } = imported(answer, { backup, here, asAsked, is: after, first, asked: there, now: byServer(game, unit), read: q.read, own: (key, r) => game.history.isOf(d.name, key, r), gone: game.history.mayBeGone })
  wrongIn(game, `the import on the ${d.name} (${answer})`, wrong)
  if (![q.backup, was, q.server, now].some(S => (S.unit ?? 'kg') === unit)) game.problems.push({ kind: 'unit', text: `the import on the ${d.name} left ${unit}` })
  say(`answers "${answer}": ${describe(after, here) || 'nothing changes here'}`)
  putInPlace(game, d, was, is, edits, how)
  // What the server has another version of, which the app could not know: the one of the backup may go, but not without a word.
  const brought = answer === 'merge' && q.read !== 'yes' ? [...after].filter(([key]) => SET_ASIDE.test(key) && !here.has(key)) : []
  const known = brought.map(([key, r]) => ({ key, t: r.t, edits: game.history.editsOf(key) }))
  // Whoever sees that discards it, and the run goes on.
  if (wrong.some(p => p.kind === 'runs again')) {
    w.inside(p, () => discard(p))
    d.unsaved.push(...noteEdit(game, d.name, [is, copyOf(p)], { timed: d.clockKnown }), { order: false })
  }
  // In the order of the backup, where this device knew of all that is in the profile.
  const orders = [q.first, q.server, now].map(S => String(routineOrder(S)))
  if (answer === 'merge' || q.read !== 'yes' || String(routineOrder(is)) !== String(routineOrder(q.backup)) || new Set(orders).size > 1) game.order.sure = false
  await w.idle()
  if (!p.dead && !saysUnsaved(p)) (d.brought ??= []).push(...known)
}

// A whole copy was put in place by a button: `edits` is what that has to mean for each record.
function putInPlace(game, d, was, is, edits, how) {
  const { order, history } = game
  const unit = { was: shown(was).get('unit'), is: shown(is).get('unit') }
  d.unsaved.push(...history.put(edits, unit, how), { order: true })
  d.chose = { at: unit.is.mark, unit: unit.is.t }
  if (String(routineOrder(was)) !== String(order.ids) || String(routineOrder(game.w.server.profile())) !== String(order.ids)) order.sure = false
  Object.assign(order, { ids: routineOrder(is), by: d.name })
  order.past.add(String(routineOrder(was)))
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
    const ready = link === 'up' && d.session && !d.wire.length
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
  export(game, d, _s, say) {
    if (!usable(d.process)) return
    game.files.push(exportFile(d.process))
    say(`exports a backup, file ${game.files.length}: ${[...shown(copyOf(d.process)).values()].map(r => r.t).join(', ')}`)
  },
  // Up to the question. That is answered at once, or before the next thing this device does (`later`).
  async import(game, d, s, say) {
    const p = d.process
    if (!usable(p) || p.app.reading) return
    const { w } = game
    const text = game.files[s.x % game.files.length]
    const { link } = d
    say(`imports file ${1 + (s.x % game.files.length)}, in ${JSON.parse(text).unit}`)
    const waits = d.wire.length > 0
    d.importing = { p, answer: s.answer, backup: JSON.parse(text), first: w.server.profile(), server: null, read: (d.session && { up: waits ? 'maybe' : 'yes', slow: 'maybe' }[link]) || 'no' }
    w.inside(p, () => importFile(p, w.fault.file?.(text) ?? text))
    await w.idle()
    if (p.dead) return
    noticed(game, d)
    // One that waits for what is still on its way asks once that is through, or has taken too long.
    if (link !== 'slow' && !waits && !asked(p) && !saysUnsaved(p)) game.problems.push({ kind: 'crash', text: `step ${s.n}: an import asks nothing${p.app.failed ? ': ' + p.app.failed : ''}` })
    if (!s.later) await answerQuestion(game, d)
  },
  async reset(game, d, _s, say) {
    const p = d.process
    if (!usable(p)) return
    const { w } = game
    const was = copyOf(p)
    say('resets everything')
    w.inside(p, () => resetAll(p))
    w.inside(p, () => w.fault.reset?.(change => edit(p, change)))
    const is = copyOf(p)
    const unit = is.unit ?? 'kg'
    const [here, after, fresh] = [was, is, p.app.DEF].map(S => shownIn(S, unit, d.name))
    const server = byServer(game, unit)
    const { edits, wrong } = wiped({ here, is: after, server, others: game.history.lastOf(), fresh, owed: key => game.history.isAhead(d.name, key, here.get(key), server.get(key), game.lost) })
    wrongIn(game, `the reset on the ${d.name}`, wrong)
    putInPlace(game, d, was, is, edits, { at: w.clock, by: d.name, timed: d.clockKnown })
    d.resetAt = { at: w.clock, fresh, answers: d.answers, timed: d.clockKnown }
    await w.idle()
  },
  'session ends'(_game, d, _s, say) {
    if (!d.session) return
    d.session = false
    say('its sign-in is over')
  },
  // Somebody else signs in on it, and out again.
  async 'other account'(game, d, _s, say) {
    const p = d.process
    if (!mustSignIn(p)) return
    const { w } = game
    say('another account signs in')
    w.inside(p, () => signIn(p, OTHER))
    await w.idle()
    if (p.dead || !asOther(p) || d.link !== 'up') return
    await w.pass(3000)
    const parts = unlike(copyOf(p), OTHERS, p.app.DEF)
    if (parts.length) game.problems.push({ kind: 'came back', text: `the other account does not see its own ${parts.join(', ')} on the ${d.name}` })
    await otherLeaves(game, d)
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
  async leave(game, d, _s, say) {
    const { w } = game
    if (!usable(d.process)) return
    say('signs out')
    // A browser may be shared: with nothing to send it keeps nothing, also when it could not ask whether the server still has
    // it all (docs/design/SYNC.md, "A server put back"). What only it had then is gone.
    if (game.lost && !d.phone && !(d.link === 'up' && d.session) && !d.process.app.state().unsyncedChanges().owed) {
      const others = game.devices.filter(o => o !== d && signedIn(o.process) && !saysUnsaved(o.process) && !o.process.app.leaving)
      const own = shown(copyOf(d.process))
      game.history.notePutBack(own, shown(w.server.profile()), [], { at: -Infinity, saved: others.map(o => [o.name, shown(copyOf(o.process))]) })
      game.order.sure = false
    }
    w.inside(d.process, () => leave(d.process))
    await w.idle()
  },
  async 'sign in'({ w }, d, _s, say) {
    if (!mustSignIn(d.process)) return
    await letGo(d)
    say('signs in')
    w.inside(d.process, () => signIn(d.process))
    await w.idle()
  },
}

// Signed out with everything sent, a device keeps nothing of what a backup brought it: what becomes of that on the server later,
// it cannot tell.
async function letGo(d) {
  const p = d.process
  const empty = ![...shown(copyOf(p)).keys()].some(key => !['unit', 'rest time'].includes(key))
  if (!p.app.state().user && empty && !(await keptOn(p)).length) d.brought = []
}

async function otherLeaves({ w, log }, d) {
  const p = d.process
  if (p.dead || !asOther(p) || p.app.away || !p.app.state().ready) return
  log.push(`     ${d.name}: the other account signs out`)
  w.inside(p, () => leave(p))
  await w.idle()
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
    // that the server has it all, and lets go of its copy. One that is reading the profile to sign in shows nothing, and that is
    // no deletion it knows of.
    const reads = d => d.process.app.state().sync.held && ![...shown(copyOf(d.process)).keys()].some(key => !['unit', 'rest time'].includes(key))
    const sure = there.filter(d => !saysUnsaved(d.process) && !d.process.app.leaving && !reads(d))
    game.history.notePutBack(was, shown(server.profile()), copies(there).map(([, shows]) => shows), { at: game.backup.at ?? -Infinity, saved: copies(sure) })
    game.order.sure = false
    game.lost = true
  },
}

// The server switches the unit for an app that asked, now: what that has to do to its numbers is worked out here.
function switched(game, d, to, convert, madeAt) {
  const { server, clock } = game.w
  const was = server.profile()
  const from = was.unit ?? 'kg'
  // One that an import or a reset chose converts, whatever the app asks for (backups.js), unless it takes back one that changed only the label.
  const chose = madeAt !== undefined && d.chose?.unit === to && Math.abs(madeAt - d.chose.at) < 1000
  const means = convert || (chose && server.unitSwitch().convert)
  const answer = server.switchUnit(to, convert, madeAt)
  // One asked for again after a later switch (a device that heard of the one before it as the server was put back) does nothing.
  if (from === to || server.profile().unit !== to) return answer
  game.switches++
  game.switchedTo[to]++
  const is = shown(server.profile())
  const should = new Map([...shown(was)].map(([key, r]) => [key, r.n !== undefined && convert ? { ...r, n: converted(r.n, from, to) } : r]))
  should.set('unit', { ...is.get('unit'), t: to })
  if (means === convert) compare(game, { n: 0, what: 'unit switch' }, should, is)
  // One that a put back server is told of again, with the time it was made, is no new choice: a later one still stands.
  const again = madeAt !== undefined && game.history.hadSwitch(is.get('unit'))
  game.history.note(shown(was), should, { at: clock, by: 'server', timed: true, convert: means, again })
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
      noticed(game, d)
      await answerQuestion(game, d)
      await otherLeaves(game, d)
      if (mustSignIn(d.process)) { await letGo(d); w.inside(d.process, () => signIn(d.process)); await w.idle() }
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
  if (devices[0].backups) problems.push(...(await aside(game)))
  if (second.length) problems.push(...second)
  else if (first.length) problems.push({ kind: 'late', was: [...new Set(first.map(p => p.kind))], text: 'until the apps are started again: ' + first.map(p => p.text).join('; ') })
}

const SET_ASIDE = /^(workout|routine) /
// What is not in the profile, and has to be somewhere else: the other account's, what "Keep profile as is" kept, and what a
// backup brought that lost to a version from before it.
async function aside({ w, devices, history }) {
  const problems = []
  const parts = unlike(w.other.profile(), OTHERS, {})
  if (parts.length) problems.push({ kind: 'came back', text: `the other account has another ${parts.join(', ')}` })
  for (const d of devices) {
    const is = shown(copyOf(d.process))
    for (const { key, t, edits } of d.brought ?? [])
      if (is.get(key)?.t !== t && history.editsOf(key) === edits && !w.inside(d.process, () => asideOn(d.process, key.replace(' ', ':'))).some(text => text.includes(t)))
        problems.push({ kind: 'not kept', text: `${key}, "${t}", which a backup brought to the ${d.name}, is gone without a word` })
    if (!d.keeps) continue
    const kept = (await keptOn(d.process)).map(k => shown(k.state))
    const gone = [...d.keeps].filter(([key, r]) => key !== 'unit' && key !== 'rest time' && !kept.some(k => k.get(key)?.t === r.t)).map(([key]) => key)
    if (gone.length) problems.push({ kind: 'not kept', text: `${gone.join(', ')} of the ${d.name}, from before the sign-in, is not kept on it` })
  }
  return problems
}

// What is wrong now: the three things that have to hold.
function judge(game) {
  const { w, devices, history, order, newer: third } = game
  heardOf(game)
  const problems = []
  const doc = w.server.profile()
  const [a, b] = devices.map(d => copyOf(d.process))
  const { DEF } = devices[0].process.app
  for (const [x, y, who] of [[a, doc, 'the phone and the server'], [b, doc, 'the other device and the server'], [a, b, 'the phone and the other device']]) {
    const parts = unlike(x, y, DEF)
    // By itself no number is wrong with it, only what a later merge would go by.
    if (parts.length) problems.push({ kind: String(parts) === 'unitSet' ? 'last switch' : 'not the same', text: `${who} do not have the same ${parts.join(', ')}` })
  }
  if (third) {
    const parts = unlike(third.doc(), doc, DEF)
    if (parts.length || !third.inStep()) problems.push({ kind: 'not the same', text: `the newer device and the server do not have the same ${parts.join(', ')}` })
  }
  const running = 'running workout'
  problems.push(...history.wrong(shown(doc), { skip: key => key.startsWith(running) }))
  for (const d of devices) problems.push(...history.wrong(shown(copyOf(d.process), d.name), { skip: key => key !== `${running} of the ${d.name}` && key.startsWith(running) })
    .filter(p => !problems.some(q => q.text === p.text)))
  // Of the routines whose being there is open, the place is as well.
  const [is, should] = [routineOrder(doc), order.ids].map((ids, _i, both) => String(ids.filter(id => both.every(all => all.includes(id)))))
  if (order.sure && !problems.length && is !== should)
    problems.push({ kind: 'order', text: `the routines are in the order ${routineOrder(doc).join(' ')}, and should be ${order.ids.join(' ')}` })
  return problems
}

// ---------------------------------------------------------------- a run that fails

/** The kinds of problem, the worst first. `gone`: a record that nobody deleted, a workout for one; `late`: all is well
    after another start of the apps, and not before. */
export const KINDS = ['start', 'crash', 'gone', 'came back', 'edit lost', 'unit', 'weight', 'untrue', 'runs again', 'not kept', 'never in step', 'not the same', 'last switch', 'order', 'late']
export const worst = problems => problems.toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))[0]

/** The fewest steps of a run that still end in its worst kind of problem, and by the same cause (`causeOf`: a known
    one or none), as far as `ms` of trying gets. */
async function shorten(run, problems, again, causeOf, ms) {
  const { kind } = worst(problems)
  const until = performance.now() + ms
  let { steps } = run
  const cause = await causeOf(run, problems)
  async function fails(some, without) {
    const shorter = { ...run, steps: some, ...(without && { [without]: undefined }) }
    const got = (await again(shorter)).problems
    return got.some(p => p.kind === kind) && (await causeOf(shorter, got)) === cause
  }
  for (const first of ['old', 'guest']) if (run[first] && (await fails(steps, first))) run = { ...run, [first]: undefined }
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
