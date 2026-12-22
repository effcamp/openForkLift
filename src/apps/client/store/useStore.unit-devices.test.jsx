// @vitest-environment happy-dom

/* The unit switched on one device while the other has something it does not know of yet (#442): every number ends
   in the unit chosen last, on both devices and the server, and of two edits of one record the later one stands,
   whatever was switched after them. Both devices are real stores (two-devices.test-helper.js). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertStateUnit, convertWeight } from '@forklift/core/units'
import { twoDevices } from './two-devices.test-helper.js'
import { putSave } from '../test/utils/saved.ts'

const workout = (id, w, note = '', d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
const LB = kg => convertWeight(kg, 'kg', 'lb')

let clock, devices, a, b, server, history
const later = (ms = 10_000) => { clock += ms }
const weightOf = (S, id) => S.workouts.find(w => w.id === id)?.entries[0].sets[0].w
const noteOf = (S, id) => S.workouts.find(w => w.id === id)?.note
const edit = (id, note, w) => S => {
  const o = S.workouts.find(x => x.id === id)
  o.note = note
  if (w) o.entries[0].sets[0].w = w
}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // a push waits to be asked for
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  devices = await twoDevices(wire, () => clock, { workouts: [workout('w1', 100, 'first'), workout('w2', 60, 'other', '2026-12-02')] })
  ;({ a, b, server, history } = devices)
  history.length = 0
  later()
})
afterEach(() => {
  devices.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Both connected again until nothing is left to send: they hold what the server does. */
async function settle() {
  a.link = b.link = 'up'
  for (let i = 0; i < 4; i++) for (const d of [a, b]) { await d.pull(); later(1000) }
  const doc = server.doc()
  for (const d of [a, b]) {
    expect(await d.on(s => s.unsyncedChanges().count)).toBe(0)
    expect([d.S.unit, d.S.workouts, d.S.bodyweight ?? [], d.S.exWeights]).toEqual([doc.unit, doc.workouts, doc.bodyweight ?? [], doc.exWeights ?? {}])
    expect(d.recs()).toMatchObject({ inflight: null, edits: {} })
  }
  const posts = server.posts.length
  for (const d of [a, b]) await d.pull()
  expect(server.posts.length).toBe(posts)
  return doc
}
/** The other device does not have to come back for it. */
async function convertedHere(id, kg) {
  a.link = 'up'
  await a.pull()
  for (const S of [a.S, server.doc()]) expect([S.unit, weightOf(S, id)]).toEqual(['lb', LB(kg)])
}
/** The server switches, and the connection is gone before the answer is there. */
async function answerLost(convert = true) {
  const { answer } = a
  a.answer = async (path, opts) => { const got = await answer(path, opts); if (path === '/api/gym/unit') { a.link = 'down'; throw new Error('offline') } return got }
  const said = await a.setUnit('lb', { convert })
  a.answer = answer
  return said
}
/** The server never held `id` with a number that says something else in the unit of the profile. */
function neverMixed(id, kg) {
  const seen = history.map(S => [S.unit, weightOf(S, id)]).filter(([, w]) => w !== undefined)
  expect(seen.filter(([unit, w]) => w !== (unit === 'lb' ? LB(kg) : kg))).toEqual([])
}

const between = { '': async () => {}, ', after a restart': async () => { await a.restart(); await b.restart() } }
describe.each(Object.entries(between))('a unit switch and a change the other device made%s', (_, restarts) => {
  it('logged before the switch, and not known to the device that switches: converted', async () => {
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')); S.bodyweight = [{ d: '2026-12-03', w: 80, t: clock }] })
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    await convertedHere('w3', 100)
    const doc = await settle()
    expect(doc.unit).toBe('lb')
    expect(weightOf(doc, 'w3')).toBe(LB(100))
    expect(doc.bodyweight[0].w).toBe(176.4)
  })

  it('logged there while the switch was on its way: converted', async () => {
    const answer = a.answer
    a.answer = async (path, opts) => {
      if (opts?.method === 'POST' && !weightOf(server.doc(), 'w3')) {
        const S = server.doc()
        S.workouts.push(workout('w3', 100, 'new', '2026-12-03'))
        server.sendFrom(server.seen(), S, clock)
      }
      return answer(path, opts)
    }
    await a.setUnit('lb')
    await restarts()
    await convertedHere('w3', 100)
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
  })

  it('logged before the switch, with the answer to the switch lost', async () => {
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
    await b.push()
    expect(await answerLost()).toBe('unheard')
    expect([a.S.unit, weightOf(a.S, 'w1'), server.doc().unit]).toEqual(['kg', 100, 'lb'])
    later()
    await restarts()
    await convertedHere('w3', 100)
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
  })

  it('edited there before the switch: the edit stays, converted', async () => {
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
    expect(weightOf(doc, 'w2')).toBe(LB(60))
  })

  it('edited here, then there, then switched here: the later edit stays, converted', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    later()
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    await restarts()
    a.link = 'up'
    expect(await a.setUnit('lb')).toBe('done')
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
  })

  it('deleted there before the switch: it stays deleted', async () => {
    await b.update(S => { S.workouts = S.workouts.filter(w => w.id !== 'w1') })
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    expect(weightOf(await settle(), 'w1')).toBeUndefined()
  })

  it('logged after the switch by a device that does not know of it: never under the wrong unit', async () => {
    await a.setUnit('lb')
    later()
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
    await restarts()
    await b.push()
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
    neverMixed('w3', 100)
  })

  // #449's description, "Why it is still open".
  it.each([['', true], [', with nothing else edited after it', false]])('edited there, later here, then switched there: the edit here stays%s', async (_, another) => {
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    a.link = 'down'
    await a.update(S => { S.restSec = 45 })
    await a.push()
    later()
    await a.update(edit('w1', 'mine', 105))
    await a.push()
    later()
    await b.setUnit('lb')
    later()
    await restarts()
    if (another) await a.update(S => { S.workouts.find(w => w.id === 'w2').note = 'else' })
    a.link = 'up'
    history.length = 0
    await a.push()
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['mine', LB(105)])
    expect(history.map(S => weightOf(S, 'w1')).filter(w => w !== LB(110) && w !== LB(105))).toEqual([])
  })

  it('edited here before that, it loses to the edit there', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    later()
    await b.update(edit('w1', 'theirs', 110))
    await b.setUnit('lb')
    later()
    await restarts()
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
  })
})

it('only the label switched here: what the other device wrote before it keeps its number too', async () => {
  await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
  await b.push()
  later()
  await a.setUnit('lb', { convert: false })
  await a.pull()
  await b.update(S => { S.workouts.push(workout('w4', 90, 'newer', '2026-12-04')) })
  const doc = await settle()
  expect([doc.unit, ...['w1', 'w3', 'w4'].map(id => weightOf(doc, id))]).toEqual(['lb', 100, 100, 90])
})

it('only the label switched there while a pull is on its way: what that brings keeps its number', async () => {
  await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
  await b.push()
  await a.update(S => { S.active = workout('run', 70) })
  const { answer } = a
  let land
  a.answer = async (path, opts) => {
    const got = await answer(path, opts)
    if (opts?.method === 'POST' || land) return got
    return new Promise(resolve => { land = () => resolve(got) })
  }
  let pull
  await a.on(s => { pull = s.pullState() })
  await b.setUnit('lb', { convert: false })
  await a.on(async () => { land(); await pull })
  a.answer = answer
  expect(weightOf(await settle(), 'w3')).toBe(100)
  expect(a.S.active.entries[0].sets[0].w).toBe(70)
})

describe('a backup in the other unit put in place, or a reset', () => {
  it('after only the label was switched: a device that was away keeps the numbers', async () => {
    b.link = 'down'
    await a.update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')) })
    await a.push()
    const backup = JSON.parse(JSON.stringify(a.S))
    later()
    await a.setUnit('lb', { convert: false })
    await a.push()
    later()
    await a.on(s => { s.importBackup(backup) })
    await a.push()
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w2', 'w3'].map(id => weightOf(doc, id))]).toEqual(['kg', 100, 60, 80])
  })

  it.each([
    ['a backup', async backup => { await a.on(s => { s.importBackup(backup) }) }],
    ['a reset', async () => { await a.on(s => s.resetEverything()) }]
  ])('%s: what the other device logged in the old unit since is converted', async (_, replace) => {
    const backup = JSON.parse(JSON.stringify(a.S))
    await a.setUnit('lb')
    await b.pull()
    later()
    b.link = 'down'
    await b.update(S => { S.workouts.push(workout('w3', 220.5, 'new', '2026-12-03')) })
    later()
    await replace(backup)
    await a.push()
    const doc = await settle()
    expect([doc.unit, weightOf(doc, 'w3')]).toEqual(['kg', 100])
  })
})

describe('a backup or a reset that keeps the unit, after a switch the other device does not know of', () => {
  const copy = () => JSON.parse(JSON.stringify(a.S))
  const logs = async w => { b.link = 'down'; await b.update(S => { S.workouts.push(workout('w3', w, 'new', '2026-12-03')) }); later() }

  it('a reset: what the other device logged in the unit before is converted', async () => {
    await a.setUnit('lb')
    await b.pull()
    later()
    await a.setUnit('kg')
    await logs(220.5)
    await a.on(s => s.resetEverything())
    await a.push()
    const doc = await settle()
    expect([doc.unit, weightOf(doc, 'w3')]).toEqual(['kg', 100])
  })

  it.each([[undefined], [{ at: 1000, convert: false }], [{ at: 1000, convert: true }]])('a backup last switched as %j: that too', async unitSet => {
    await logs(100)
    await a.setUnit('lb')
    later()
    await a.on(s => { s.importBackup({ ...copy(), unitSet }) })
    await a.push()
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w3'].map(id => weightOf(doc, id))]).toEqual(['lb', LB(100), LB(100)])
  })

  it.each([[false], [true]])('a backup in the other unit merged in, last switched there with the numbers converted: %j', async convert => {
    const backup = { ...copy(), unit: 'lb', unitSet: { at: 1000, convert }, workouts: [workout('w9', 200, 'old', '2026-11-01')] }
    await logs(100)
    await a.on(async s => { s.importBackup(backup, { mergeWith: await s.importConflict(backup) }) })
    await a.push()
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w3', 'w9'].map(id => weightOf(doc, id))]).toEqual(['lb', LB(100), LB(100), 200])
  })

  it.each([
    ['put in place', 'up', false], ['put in place', 'down', false], ['merged in', 'up', true],
  ])('only the label switched there, and a backup %s here before that was known (%s): its numbers stay', async (_, link, merge) => {
    const backup = copy()
    await b.setUnit('lb', { convert: false })
    later()
    a.link = link
    const mergeWith = merge ? await a.on(s => s.importConflict({ ...backup, workouts: [] })) : null
    await a.on(s => { s.importBackup(backup, { mergeWith }) })
    await a.push().catch(() => {})
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w2'].map(id => weightOf(doc, id))]).toEqual(['kg', 100, 60])
  })

  it.each([['a reset', true], ['a backup', false]])('%s after an edit there of what it does not know was changed: the later one stays', async (_, reset) => {
    const backup = copy()
    const rest = backup.restSec
    await a.update(S => { S.restSec = rest + 15 })
    await a.push()
    later()
    b.link = 'down'
    await b.update(S => { S.restSec = rest + 30 })
    later()
    await a.on(s => reset ? s.resetEverything() : s.importBackup(backup))
    await a.push()
    expect((await settle()).restSec).toBe(rest)
  })

  it.each([[false], [true]])('a backup that was last switched with only the label: the workout under way is converted (merged in: %j)', async merge => {
    await a.update(S => { S.active = { id: 'now', start: 1, entries: [{ id: 'bench', sets: [{ w: 100, r: 5 }] }] } })
    const backup = { ...copy(), active: null, unit: 'lb', unitSet: { at: 1000, convert: false }, workouts: [workout('w9', 200)] }
    const mergeWith = merge ? await a.on(s => s.importConflict(backup)) : null
    await a.on(s => { s.importBackup(backup, { mergeWith }) })
    expect(a.S.active.entries[0].sets[0].w).toBe(LB(100))
  })

  it('such a backup merged in with nobody signed in: what is here is converted', async () => {
    const backup = { ...copy(), unit: 'lb', unitSet: { at: 1000, convert: false }, workouts: [workout('w9', 200)] }
    await a.on(async s => {
      a.useStore.setState({ user: null })
      s.importBackup(backup, { mergeWith: await s.importConflict(backup) })
    })
    expect(['w1', 'w9'].map(id => weightOf(a.S, id))).toEqual([LB(100), 200])
  })

  it('switched there, and a backup put in place here before that was known: the unit of the backup', async () => {
    const backup = copy()
    await b.setUnit('lb')
    later()
    await logs(220.5)
    await a.on(s => { s.importBackup(backup) })
    await a.push()
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w3'].map(id => weightOf(doc, id))]).toEqual(['kg', 100, 100])
  })

  it('switched here too before it, without a connection: the unit of the backup', async () => {
    const backup = copy()
    a.link = 'down'
    await b.setUnit('lb')
    later()
    // No push is tried between the two.
    await a.on(s => { s.importBackup({ ...backup, unit: 'lb' }) })
    later()
    await a.on(s => { s.importBackup(backup) })
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w2'].map(id => weightOf(doc, id))]).toEqual(['kg', 100, 60])
  })
})

it('an exercise with a unit of its own, set together with the workout: converted exactly', async () => {
  await b.update(S => { S.exUnit = { bench: { unit: 'kg', _ts: clock } }; S.workouts.push(workout('w3', 35, 'new', '2026-12-03')) })
  await b.push()
  await a.setUnit('lb')
  await a.pull()
  expect(weightOf(await settle(), 'w3')).toBe(77.1618)
})

// #501: the plan of a backup exercise sits inside the plan of the one it stands in for.
describe('a backup exercise with a plan of its own', () => {
  const slot = (kg, backupKg) => ({ id: 'bench', sets: 3, reps: 5, weight: kg, subs: ['press'], subCfg: { press: { sets: 3, reps: 8, weight: backupKg } } })
  const plans = S => S.routines.map(r => [r.id, r.ex[0].weight, r.ex[0].subCfg.press.weight])
  const routine = (id, kg, backupKg) => S => { S.routines = [...(S.routines || []), { id, name: id, ex: [slot(kg, backupKg)] }] }

  it('switched on one device: both hold the same numbers, and the first ones after switching back on the other', async () => {
    await b.update(routine('r1', 100, 70))
    await b.push()
    await a.pull()
    later()
    b.link = 'down'
    await b.update(S => { routine('r2', 80, 60)(S); S.active = { id: 'run', d: '2026-12-03', start: 5, entries: [{ id: 'bench', sets: [], target: slot(100, 70) }] } })
    later()
    await a.setUnit('lb')
    await settle()
    for (const S of [a.S, b.S, server.doc()]) expect(plans(S)).toEqual([['r1', LB(100), LB(70)], ['r2', LB(80), LB(60)]])
    expect(b.S.active.entries[0].target).toEqual(slot(LB(100), LB(70)))
    later()
    await b.setUnit('kg')
    await settle()
    for (const S of [a.S, b.S, server.doc()]) expect(plans(S)).toEqual([['r1', 100, 70], ['r2', 80, 60]])
    expect(b.S.active.entries[0].target).toEqual(slot(100, 70))
  })

  it('a backup file in the other unit: what it is merged with and the running workout go over to its unit', async () => {
    const file = JSON.parse(JSON.stringify(a.S))
    await a.setUnit('lb')
    later()
    await a.update(S => { routine('r1', LB(100), LB(70))(S); S.active = { id: 'run', d: '2026-12-03', start: 5, entries: [{ id: 'bench', sets: [], target: slot(LB(100), LB(70)) }] } })
    await a.push()
    later()
    const held = server.doc()
    await a.on(s => { s.importBackup(file, { mergeWith: { state: held, rev: 0 } }) })
    expect([a.S.unit, plans(a.S)]).toEqual(['kg', [['r1', 100, 70]]])
    expect(a.S.active.entries[0].target).toEqual(slot(100, 70))
  })

  // The units of the exercises were left behind when only the running workout was converted.
  it('a backup file in the other unit: a backup shown in a unit of its own is converted exactly in the running workout', async () => {
    const file = JSON.parse(JSON.stringify(a.S))
    await a.setUnit('lb')
    later()
    await a.update(S => { S.exUnit = { press: { unit: 'lb', _ts: clock } }; S.active = { id: 'run', d: '2026-12-03', start: 5, entries: [{ id: 'bench', sets: [], target: slot(LB(100), 45) }] } })
    later()
    await a.on(s => { s.importBackup(file) })
    expect(a.S.active.entries[0].target).toEqual(slot(100, 20.4117))
  })
})

it('a sign-in meets a record still in the old unit: converted, and an edit of it there is right too', async () => {
  await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
  await b.push()
  // As a backup in the other unit leaves it that is only half sent: the unit goes first.
  server.write({ ...server.doc(), unit: 'lb', unitSet: { at: clock, convert: true } }, clock)
  const there = server.recs.get('workout:w3')
  expect([server.doc().unit, there.unit, there.data.entries[0].sets[0].w]).toEqual(['lb', 'kg', 100])
  await b.on(async () => { putSave({ sync: null }); putSave({ S: null }) })
  await b.restart()
  await b.on(s => s.adoptProfile())
  expect(weightOf(b.S, 'w3')).toBe(LB(100))
  await b.update(S => { S.workouts.find(w => w.id === 'w3').note = 'edited' })
  await b.push()
  const doc = await settle()
  expect([noteOf(doc, 'w3'), weightOf(doc, 'w3')]).toEqual(['edited', LB(100)])
})

it('a server put back from a backup, in the other unit: a change still goes out', async () => {
  await a.setUnit('lb')
  later()
  Object.assign(server.recs.get('setting:unit'), { data: 'kg' })
  await a.update(edit('w1', 'mine', 200))
  await a.push()
  expect(noteOf(server.doc(), 'w1')).toBe('mine')
})

// In orders nobody thought of. Every edit has a time of its own, so what each record ends as is known: what the
// last edit of it left, whichever device that was made on, in the unit switched to last. More of them with
// VITE_SWEEP (some 200 at a time: each one loads the app several times, and memory runs out) and VITE_SWEEP_FROM.
describe('any order', () => {
  async function play(seed, { imports = false } = {}) {
    let x = seed
    const rnd = k => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % k }
    const pages = seed % 2 ? 3 : Infinity
    let unit = 'kg' // the last the server was asked for
    for (const d of [a, b]) {
      d.onWay = []
      d.straight = d.answer
      d.answer = (path, opts) => new Promise((resolve, reject) => {
        const lose = () => reject(new Error('offline'))
        d.onWay.push({ lose, go: async () => {
          const got = await devices.reach(path, opts)
          if (path === '/api/gym/unit') unit = JSON.parse(opts.body).unit
          if (got.records) {
            const records = got.records.slice(0, pages)
            Object.assign(got, { records, more: got.records.length > pages, cursor: records.at(-1)?.seq ?? got.cursor })
          }
          d.onWay.push({ lose, go: async () => resolve(got) })
        } })
      })
    }
    const last = new Map([['w1', { note: 'first', kg: 100 }], ['w2', { note: 'other', kg: 60 }]])
    let made = 2, target = null
    const kgOf = new Map([['first', 100], ['other', 60]]) // the weight each note was written with
    const typed = (d, kg) => (d.S.unit === 'lb' ? LB(kg) : kg)
    const change = async (d, step) => {
      const note = d.name + step, kg = 40 + 5 * rnd(30)
      kgOf.set(note, kg)
      const id = d.S.workouts[rnd(d.S.workouts.length || 1)]?.id
      const what = rnd(8)
      if (what === 7) { target = kg; return d.update(S => { S.targetW = S.unit === 'lb' ? kg * 2 : kg }) }
      if (!id || what === 0) {
        const at = 'w' + ++made
        last.set(at, { note, kg })
        return d.update(S => { S.workouts.push(workout(at, typed(d, kg), note, '2026-12-1' + rnd(9))) })
      }
      if (what === 1) { last.set(id, null); return d.update(S => { S.workouts = S.workouts.filter(w => w.id !== id) }) }
      last.set(id, { note, kg })
      return d.update(edit(id, note, typed(d, kg)))
    }
    for (let i = 0; i < 60; i++) {
      clock += 20_000 // an answer is so late that it says nothing of the clock (clockOffset)
      const d = [a, b][rnd(2)]
      const act = rnd(15)
      if (act < 3) await change(d, i)
      else if (act === 3) await d.on(s => { void s.pushState() })
      else if (act === 4) await d.on(s => { void s.pullState() })
      else if (act < 12 && d.onWay.length) {
        const [m] = d.onWay.splice(rnd(d.onWay.length), 1)
        await d.on(() => (rnd(6) ? m.go() : m.lose()))
      } else if (act === 12) {
        const to = d.S.unit === 'lb' ? 'kg' : 'lb'
        await d.on(s => { void s.setUnit(to) })
      } else if (act === 13 && !rnd(3)) {
        d.onWay.length = 0
        await d.restart()
      } else if (act === 14 && imports) {
        const backup = JSON.parse(JSON.stringify(convertStateUnit(d.S, rnd(2) ? 'lb' : 'kg')))
        delete backup.active
        if (rnd(2)) delete backup.unitSet
        await d.on(s => { s.importBackup(backup) })
      }
    }
    for (const d of [a, b]) {
      while (d.onWay.length) await d.on(() => d.onWay.shift().go())
      d.answer = d.straight
    }
    later()
    const doc = await settle()
    const near = (w, kg) => Math.abs((doc.unit === 'lb' ? w / 2.2046 : w) - kg) < 1
    // Of what a backup brings back only the numbers are known: each is still the one written with its note.
    if (imports) return doc.workouts.filter(w => !near(weightOf(doc, w.id), kgOf.get(w.note))).map(w => [w.note, weightOf(doc, w.id), kgOf.get(w.note)])
    const wrong = [...last].filter(([id, e]) => (e ? noteOf(doc, id) !== e.note || !near(weightOf(doc, id), e.kg) : noteOf(doc, id) !== undefined))
      .map(([id, e]) => ({ id, ...e, is: [noteOf(doc, id), weightOf(doc, id)] }))
    return { unit: doc.unit === unit, wrong, target: target === null || doc.targetW > 0 }
  }
  const N = Number(import.meta.env.VITE_SWEEP) || 20
  const from = Number(import.meta.env.VITE_SWEEP_FROM) || 0
  it.each(Array.from({ length: N }, (_, i) => from + i + 1))('every number in the unit chosen last, as its last edit left it (%i)', async seed => {
    expect(await play(seed)).toEqual({ unit: true, wrong: [], target: true })
  })
  it.each(Array.from({ length: N }, (_, i) => from + i + 1))('with backups in either unit put in place in between (%i)', async seed => {
    expect(await play(seed, { imports: true })).toEqual([])
  })
})
