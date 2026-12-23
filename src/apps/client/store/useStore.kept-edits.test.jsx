// @vitest-environment happy-dom

/* A sign-out with an edit that was not sent keeps the copy, and the next sign-in gives that edit back, and nothing
   else of it (#451): what another device changed meanwhile stays, and of two edits of one record the later one
   stands. Both devices are real stores (two-devices.test-helper.js). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertWeight } from '@forklift/core/units'
import { twoDevices } from './two-devices.test-helper.js'
import { putSave, saved } from '../test/utils/saved.ts'
import { listSetAside } from '../lib/set-aside.ts'

const ME = { id: 'me', name: 'Olga' }
const workout = (id, w, note = '', d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
const LB = kg => convertWeight(kg, 'kg', 'lb')

// How much localStorage holds. In place before anything reads it: happy-dom keeps the method it met first.
let room = Infinity
const used = () => Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0)
const realSet = Reflect.get(Storage.prototype, 'setItem')
vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
  const had = room < Infinity && this.getItem(k) !== null ? k.length + this.getItem(k).length : 0
  if (room < Infinity && used() - had + k.length + v.length > room) throw new DOMException('full', 'QuotaExceededError')
  return realSet.call(this, k, v)
})

let clock, devices, a, b, server
const later = (ms = 10_000) => { clock += ms }
const find = (S, id) => S.workouts.find(w => w.id === id)
const weightOf = (S, id) => find(S, id)?.entries[0].sets[0].w
const note = (id, text) => S => { find(S, id).note = text }

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // a push waits to be asked for
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  room = Infinity
  devices = await twoDevices(wire, () => clock, {
    restSec: 90,
    workouts: [workout('w1', 100, 'first'), workout('w2', 60, 'other', '2026-12-02'), workout('w3', 80, 'third', '2026-12-03')],
  })
  ;({ a, b, server } = devices)
  later()
})
afterEach(() => {
  devices.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function signOut() {
  a.link = 'down'
  const r = await a.on(s => s.signOut({ force: true }))
  later()
  return r
}
async function signIn(ask = async () => true) {
  a.link = 'up'
  await a.on(async s => {
    s.setUser(ME, { adopt: true })
    await s.adoptProfile(ask)
  })
  later()
}
const stashes = () => a.on(() => (Object.keys(saved().stashes).length ? saved().stashes : null))
const changeStash = async change => {
  await a.on(() => {
    const all = saved().stashes
    for (const e of Object.values(all)) change(e)
    putSave({ stashes: all })
  })
  await a.restart()
  a.useStore.setState({ user: null })
}
/** Both devices and the server hold the same, nothing is left to send, and nothing is kept any more. */
async function settled() {
  for (let i = 0; i < 3; i++) for (const d of [a, b]) { await d.pull(); later(1000) }
  const doc = server.doc()
  for (const d of [a, b]) {
    expect(await d.on(s => s.unsyncedChanges())).toEqual({ owed: false, count: 0 })
    expect([d.S.unit, d.S.restSec, d.S.workouts, d.S.exNotes]).toEqual([doc.unit, doc.restSec, doc.workouts, doc.exNotes ?? {}])
  }
  expect(await stashes()).toBeNull()
  return doc
}

it('gives back only the edit that was not sent', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  expect(await signOut()).toMatchObject({ owed: true, count: 1, stashed: true })
  await b.update(S => { note('w2', 'theirs')(S); S.restSec = 45; S.exNotes = { squat: 'theirs' }; S.workouts = S.workouts.filter(w => w.id !== 'w3') })
  await b.push()
  const sent = server.sent().length
  await signIn()
  expect(server.sent().slice(sent).map(c => c.kind + ':' + c.id)).toEqual(['workout:w1'])
  const doc = await settled()
  expect(doc.workouts.map(w => [w.id, w.note])).toEqual([['w1', 'mine'], ['w2', 'theirs']])
  expect([doc.restSec, doc.exNotes]).toEqual([45, { squat: 'theirs' }])
})

it('a later edit of the same record made elsewhere wins over it, an earlier one does not', async () => {
  a.link = 'down'
  await b.update(note('w2', 'theirs, earlier'))
  await b.push()
  later()
  await a.update(S => { note('w1', 'mine')(S); note('w2', 'mine')(S); S.restSec = 30 })
  await signOut()
  await b.update(S => { note('w1', 'theirs, later')(S); S.restSec = 45 })
  await b.push()
  later()
  await signIn()
  const doc = await settled()
  expect([find(doc, 'w1').note, find(doc, 'w2').note, doc.restSec]).toEqual(['theirs, later', 'mine', 45])
})

it('a workout logged and one deleted without a connection both go out', async () => {
  a.link = 'down'
  await a.update(S => { S.workouts = [...S.workouts.filter(w => w.id !== 'w3'), workout('w4', 70, 'new', '2026-12-04')] })
  await signOut()
  await b.update(S => { S.restSec = 45 })
  await b.push()
  await signIn()
  const doc = await settled()
  expect([doc.workouts.map(w => w.id), doc.restSec]).toEqual([['w1', 'w2', 'w4'], 45])
})

it('an edit whose answer was lost is not sent over a later one', async () => {
  a.link = 'deaf'
  await a.update(note('w1', 'mine'))
  await a.push()
  await signOut()
  await b.pull()
  await b.update(note('w1', 'theirs, later'))
  await b.push()
  await signIn()
  expect(find(await settled(), 'w1').note).toBe('theirs, later')
})

it('the unit switched elsewhere meanwhile: the edit is converted', async () => {
  a.link = 'down'
  await a.update(S => { find(S, 'w1').entries[0].sets[0].w = 105 })
  await signOut()
  await b.setUnit('lb')
  await signIn()
  const doc = await settled()
  expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['lb', LB(105), LB(60)])
})

it('only its label switched elsewhere meanwhile: every number of the account stays, and what was logged signed out is converted', async () => {
  a.link = 'down'
  await a.update(S => { find(S, 'w1').entries[0].sets[0].w = 105 })
  await signOut()
  await a.update(S => { S.active = workout('run', 40) })
  await b.setUnit('lb', { convert: false })
  await signIn()
  expect(a.S.active.entries[0].sets[0].w).toBe(LB(40))
  const doc = await settled()
  expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['lb', 105, 60])
})

it('what was logged signed out is added beside it, with the workout running', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await signOut()
  await a.update(S => { S.workouts.push(workout('g1', 50, 'guest', '2026-12-05')); S.active = workout('run', 40) })
  await b.update(S => { S.restSec = 45 })
  await b.push()
  await signIn()
  expect(a.S.active?.id).toBe('run')
  const doc = await settled()
  expect([doc.workouts.map(w => w.id), find(doc, 'w1').note, doc.restSec]).toEqual([['w1', 'w2', 'w3', 'g1'], 'mine', 45])
})

it('a workout running at a sign-out with nothing owed comes back alone', async () => {
  await a.update(S => { S.active = workout('run', 40) })
  await a.push()
  a.link = 'up'
  await a.on(s => s.signOut())
  await b.update(S => { S.restSec = 45; S.exNotes = { squat: 'theirs' } })
  await b.push()
  const sent = server.sent().length
  await signIn()
  expect(a.S.active?.id).toBe('run')
  expect(server.sent().length).toBe(sent)
  expect((await settled()).restSec).toBe(45)
})

it('the sign-in back cannot send: the edits wait here with their own times', async () => {
  a.link = 'down'
  await a.update(S => { note('w1', 'mine')(S); note('w2', 'mine')(S) })
  await signOut()
  await b.update(note('w1', 'theirs, later'))
  await b.push()
  const answer = a.answer
  let calls = 0
  a.answer = (path, opts) => { if (++calls > 1) throw new Error('offline'); return answer(path, opts) }
  await signIn()
  expect((await a.on(s => s.unsyncedChanges())).count).toBe(1)
  await a.restart()
  a.answer = answer
  const doc = await settled()
  expect([find(doc, 'w1').note, find(doc, 'w2').note]).toEqual(['theirs, later', 'mine'])
  expect(await a.on(() => listSetAside('me').pieces.map(p => [p.key, p.data.note]))).toEqual([['workout:w1', 'mine']])
})

it('kept again before the server could be reached: the first edit is still there', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await signOut()
  await a.update(S => { S.workouts.push(workout('g1', 50, 'guest', '2026-12-05')) })
  await a.on(async s => {
    s.setUser(ME, { adopt: true })
    await expect(s.adoptProfile(async () => true)).rejects.toThrow("offline")
  })
  await signOut()
  await b.update(S => { S.restSec = 45; note('w2', 'theirs')(S) })
  await b.push()
  await signIn()
  const doc = await settled()
  expect(doc.workouts.map(w => [w.id, w.note])).toEqual([['w1', 'mine'], ['w2', 'theirs'], ['w3', 'third'], ['g1', 'guest']])
  expect(doc.restSec).toBe(45)
})

it('another account signed in here meanwhile: the same', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await a.on(s => { s.setUser(null) }) // the session ended
  await a.on(s => { s.setUser({ id: 'other', name: 'Bo' }) })
  await a.on(s => { s.setUser(null) })
  later()
  await b.update(S => { note('w2', 'theirs')(S); S.restSec = 45 })
  await b.push()
  await signIn()
  const doc = await settled()
  expect([find(doc, 'w1').note, find(doc, 'w2').note, doc.restSec]).toEqual(['mine', 'theirs', 45])
})

it('a record that does not read any more is not deleted on the server', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await signOut()
  await changeStash(e => { find(e.state, 'w2').entries = 'broken'; find(e.state, 'w3').d = null })
  await signIn()
  const doc = await settled()
  expect(doc.workouts.map(w => [w.id, w.note, w.d, weightOf(doc, w.id)])).toEqual([
    ['w1', 'mine', '2026-12-01', 100], ['w2', 'other', '2026-12-02', 60], ['w3', 'third', '2026-12-03', 80]])
})

it('nor is one whose row lost its id', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await signOut()
  await changeStash(e => { delete find(e.state, 'w2').id; e.state.workouts[2] = null })
  await signIn()
  const doc = await settled()
  for (const [id, text] of [['w1', 'mine'], ['w2', 'other'], ['w3', 'third']]) expect(find(doc, id)?.note).toBe(text)
  expect(server.sent().filter(c => c.deleted)).toEqual([])
})

it('a guest whose sign-in was never answered signs in again: the account keeps all it has', async () => {
  await a.on(s => s.signOut())
  await a.update(S => { S.workouts.push(workout('g1', 50, 'guest', '2026-12-05')) })
  // The server is read, and the question is still open when the session ends.
  await a.on(s => { s.setUser(ME, { adopt: true }); void s.adoptProfile(() => new Promise(() => {})) })
  await a.on(s => { s.setUser(null) })
  a.link = 'down'
  await a.on(async s => {
    s.setUser(ME, { adopt: true })
    await expect(s.adoptProfile(async () => true)).rejects.toThrow('offline')
  })
  await signOut()
  await signIn()
  expect((await settled()).workouts.map(w => w.id)).toEqual(['w1', 'w2', 'w3', 'g1'])
})

it('the same without a sign-out in between: nothing is taken for deleted', async () => {
  await a.on(s => s.signOut())
  await a.update(S => { S.workouts.push(workout('g1', 50, 'guest', '2026-12-05')) })
  await a.on(s => { s.setUser(ME, { adopt: true }); void s.adoptProfile(() => new Promise(() => {})) })
  await a.on(s => { s.setUser(null) })
  await signIn()
  expect((await settled()).workouts.map(w => w.id)).toEqual(['w1', 'w2', 'w3', 'g1'])
})

it('too little room for the kept copy and where it stood: the copy is kept', async () => {
  a.link = 'down'
  await a.update(note('w1', 'mine'))
  await a.on(async s => {
    s.setUser(null)
    room = used() + 300
    s.setUser({ id: 'other', name: 'Bo' })
    room = Infinity
    s.setUser(null)
  })
  expect(find(Object.values(await stashes())[0].state, 'w1').note).toBe('mine')
  await signIn()
  expect(find(await settled(), 'w1').note).toBe('mine')
})

describe('a kept copy with nothing to tell what was not sent', () => {
  // As the versions up to v0.69 kept it, and those before the server's starts did.
  let before
  beforeEach(() => { ({ heard: before, ...before } = server.inStepBefore('me')) })

  it('from an earlier version of the app: the edit is not lost', async () => {
    a.link = 'down'
    await a.update(S => { note('w1', 'mine')(S); S.workouts.push(workout('w4', 70, 'new', '2026-12-04')) })
    await signOut()
    await changeStash(e => { delete e.sync })
    await signIn()
    const doc = await settled()
    expect([find(doc, 'w1').note, weightOf(doc, 'w4')]).toEqual(['mine', 70])
  })

  it('the server has lost the profile since: all of the copy goes back', async () => {
    a.link = 'down'
    await a.update(note('w1', 'mine'))
    await signOut()
    await changeStash(e => { e.sync = before })
    server.recs.clear()
    await signIn()
    expect(server.doc().workouts.map(w => [w.id, w.note])).toEqual([['w1', 'mine'], ['w2', 'other'], ['w3', 'third']])
  })

  it('the server was put back from a backup and written to since: what it lost goes back', async () => {
    a.link = 'down'
    await a.update(note('w1', 'mine'))
    const at = clock
    await signOut()
    await changeStash(e => { e.sync = { ...before, edits: { 'workout:w1': { at, h: 'x' } } } })
    server.recs.delete('workout:w3')
    await b.update(S => { S.restSec = 45 })
    await b.push()
    await signIn()
    expect(server.doc().workouts.map(w => [w.id, w.note])).toEqual([['w1', 'mine'], ['w2', 'other'], ['w3', 'third']])
  })
})
