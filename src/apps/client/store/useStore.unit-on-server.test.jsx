// @vitest-environment happy-dom

/* The app as it is, beside a newer one that has the server switch kg and lb (sync.switchUnit, #502): to it that is
   another device's switch, made all at once. No number is converted twice, or not at all. Both devices are real
   stores (two-devices.test-helper.js), and the server's part is the pretend server's, which src/packages/db compares
   with the real one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertWeight } from '@forklift/core/units'
import { twoDevices } from './two-devices.test-helper.js'

const workout = (id, w, note = '', d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
const LB = kg => convertWeight(kg, 'kg', 'lb')

let clock, devices, a, b, server
const later = (ms = 10_000) => { clock += ms }
const weightOf = (S, id) => S.workouts.find(w => w.id === id)?.entries[0].sets[0].w
const noteOf = (S, id) => S.workouts.find(w => w.id === id)?.note
const running = S => S.active?.entries[0].sets[0].w
const edit = (id, note, w) => S => {
  const o = S.workouts.find(x => x.id === id)
  o.note = note
  o.entries[0].sets[0].w = w
}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // a push waits to be asked for
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  devices = await twoDevices(wire, () => clock, { workouts: [workout('w1', 100, 'first'), workout('w2', 60, 'other', '2026-12-02')] })
  ;({ a, b, server } = devices)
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
    expect([d.S.unit, d.S.workouts]).toEqual([doc.unit, doc.workouts])
  }
  const posts = server.posts.length
  for (const d of [a, b]) await d.pull()
  expect(server.posts.length).toBe(posts)
  return doc
}

describe.each([['converted', true, LB], ['only the label', false, kg => kg]])('switched on the server, %s', (_, convert, inLb) => {
  it('the devices take it over, and send none of it back', async () => {
    server.switchUnit('lb', convert)
    const seq = server.cursor()
    later()
    const doc = await settle()
    expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['lb', inLb(100), inLb(60)])
    expect(server.cursor()).toBe(seq)
  })

  it('an edit, a new workout and the one running, none of them known to the server: they come over once', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    await a.update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')); S.active = workout('run', 70, 'running', '2026-12-03') })
    later()
    server.switchUnit('lb', convert)
    later()
    const doc = await settle()
    expect([doc.unit, noteOf(doc, 'w1'), ...['w1', 'w2', 'w3'].map(id => weightOf(doc, id))]).toEqual(['lb', 'mine', inLb(105), inLb(60), inLb(80)])
    expect(running(a.S)).toBe(inLb(70))
  })

  it('the same after a restart, and with the first answer lost', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    await a.restart()
    later()
    server.switchUnit('lb', convert)
    a.link = 'deaf'
    await a.push()
    later()
    const doc = await settle()
    expect([doc.unit, noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['lb', 'mine', inLb(105)])
  })

  it('there and back while a device was away: the numbers are where they were', async () => {
    a.link = 'down'
    server.switchUnit('lb', convert)
    later()
    server.switchUnit('kg', convert)
    later()
    const doc = await settle()
    expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['kg', 100, 60])
  })
})

it('a device that switched by itself to the same unit, without a connection: converted once', async () => {
  a.link = 'down'
  await a.setUnit('lb')
  await a.update(edit('w1', 'mine', LB(105)))
  later()
  server.switchUnit('lb', true)
  later()
  const doc = await settle()
  expect([doc.unit, noteOf(doc, 'w1'), weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['lb', 'mine', LB(105), LB(60)])
})

it('one that switched by itself with only the label: a third, away all the while, still converts what only it has', async () => {
  a.link = b.link = 'down'
  await a.update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')); S.active = workout('run', 70, 'running', '2026-12-03') })
  server.switchUnit('lb', true)
  later()
  await b.setUnit('lb', { convert: false })
  later()
  b.link = 'up'
  await b.pull()
  await b.push()
  const doc = await settle()
  expect([doc.unit, ...['w1', 'w2', 'w3'].map(id => weightOf(doc, id))]).toEqual(['lb', LB(100), LB(60), LB(80)])
  expect(running(a.S)).toBe(LB(70))
})

it('a device that switched before, and hears of the switch back on the server: back once', async () => {
  await a.setUnit('lb')
  later()
  b.link = 'down'
  await b.update(edit('w1', 'theirs', 110))
  server.switchUnit('kg', true)
  later()
  const doc = await settle()
  expect([doc.unit, noteOf(doc, 'w1'), weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['kg', 'theirs', 110, 60])
})

it('a device that switches after it, back: the later one counts', async () => {
  server.switchUnit('lb', true)
  later()
  await a.pull()
  await a.setUnit('kg')
  const doc = await settle()
  expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['kg', 100, 60])
})
