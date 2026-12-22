// @vitest-environment happy-dom

/* kg and lb are switched by the server (sync.switchUnit, #502), all of it at once: a device asks, and takes it over as
   any other does. No number is converted twice, or not at all, and without a connection nothing is switched. Both
   devices are real stores (two-devices.test-helper.js), and the server's part is the pretend server's, which
   src/packages/db compares with the real one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertStateUnit, convertWeight } from '@forklift/core/units'
import { hashOf } from '../lib/record-sync.ts'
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

describe.each([['the numbers converted', true, LB], ['only the label', false, kg => kg]])('asked for on a device, %s', (_, convert, inLb) => {
  const unsent = async () => {
    await a.update(edit('w1', 'mine', 105))
    await a.update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')); S.active = workout('run', 70, 'running', '2026-12-03') })
  }
  const shown = S => [S.unit, noteOf(S, 'w1'), ...['w1', 'w2', 'w3'].map(id => weightOf(S, id))]
  const all = ['lb', 'mine', inLb(105), inLb(60), inLb(80)]
  /** The next request of the switch itself: what becomes of it. */
  function atSwitch(d, run) {
    const { answer } = d
    d.answer = (path, opts) => {
      if (path !== '/api/gym/unit') return answer(path, opts)
      d.answer = answer
      return run(() => answer(path, opts))
    }
  }

  it('with a connection: what was not sent goes first, and all of it is switched once', async () => {
    a.link = 'down'
    await unsent()
    a.link = 'up'
    expect(await a.setUnit('lb', { convert })).toBe('done')
    expect([shown(a.S), running(a.S)]).toEqual([all, inLb(70)])
    expect(shown(await settle())).toEqual(all)
    expect(running(a.S)).toBe(inLb(70))
  })

  it.each(['down', 'deaf'])('without one (%s): nothing changes, here or there, now or later', async link => {
    a.link = link
    await unsent()
    const was = JSON.stringify(a.S)
    expect(await a.setUnit('lb', { convert })).toBe('offline')
    expect(JSON.stringify(a.S)).toBe(was)
    await a.restart()
    expect(shown(await settle())).toEqual(['kg', 'mine', 105, 60, 80])
    expect(running(a.S)).toBe(70)
  })

  it.each([['', async () => {}], [', and the app started again', () => a.restart()]])('the connection gone before the answer is there%s: it follows once, with what was edited since', async (_, between) => {
    await unsent()
    atSwitch(a, async go => { await go(); a.link = 'down'; throw new Error('offline') })
    expect(await a.setUnit('lb', { convert })).toBe('unheard')
    expect([a.S.unit, running(a.S), server.doc().unit]).toEqual(['kg', 70, 'lb'])
    later()
    await a.update(edit('w2', 'since', 65))
    await a.update(S => { S.active.entries[0].sets[0].w = 75 })
    await between()
    const doc = await settle()
    expect([shown(doc), noteOf(doc, 'w2'), running(a.S)]).toEqual([['lb', 'mine', inLb(105), inLb(65), inLb(80)], 'since', inLb(75)])
  })

  it('that the request never arrived is said as well, and asked for again it is done once', async () => {
    await unsent()
    atSwitch(a, async () => { throw new Error('offline') })
    expect(await a.setUnit('lb', { convert })).toBe('refused')
    expect([a.S.unit, server.doc().unit]).toEqual(['kg', 'kg'])
    expect(await a.setUnit('lb', { convert })).toBe('done')
    expect(shown(await settle())).toEqual(all)
  })

  it('an edit made while the server switches comes over once', async () => {
    atSwitch(a, async go => {
      const got = await go()
      later()
      a.useStore.getState().update(edit('w1', 'mine', 105))
      a.useStore.getState().update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')) })
      return got
    })
    expect(await a.setUnit('lb', { convert })).toBe('done')
    expect(shown(a.S)).toEqual(all)
    expect(shown(await settle())).toEqual(all)
  })

  it('a second tap while it runs asks nothing more', async () => {
    let asked = 0
    const { answer } = a
    a.answer = (path, opts) => { if (path === '/api/gym/unit') asked++; return answer(path, opts) }
    expect(await a.on(s => Promise.all([s.setUnit('lb', { convert }), s.setUnit('lb', { convert: !convert })]))).toEqual(['done', 'done'])
    expect(asked).toBe(1)
    expect([a.S.unit, weightOf(a.S, 'w1')]).toEqual(['lb', inLb(100)])
  })

  it('a server put back to a backup is read first, and then switches', async () => {
    const backup = server.backup()
    await unsent()
    await a.push()
    later()
    // Between the sync before the switch and the switch itself.
    atSwitch(a, go => { server.putBack(backup); later(); return go() })
    expect(await a.setUnit('lb', { convert })).toBe('done')
    expect(shown(await settle())).toEqual(all)
  })
})

it('asked for when another device has done it already: that is taken over, and nothing is switched again', async () => {
  a.link = b.link = 'down'
  await a.update(S => { S.workouts.push(workout('w3', 80, 'new', '2026-12-03')); S.active = workout('run', 70, 'running', '2026-12-03') })
  server.switchUnit('lb', true)
  later()
  b.link = 'up'
  expect(await b.setUnit('lb', { convert: false })).toBe('done')
  expect(weightOf(b.S, 'w1')).toBe(LB(100))
  const doc = await settle()
  expect([doc.unit, ...['w1', 'w2', 'w3'].map(id => weightOf(doc, id))]).toEqual(['lb', LB(100), LB(60), LB(80)])
  expect(running(a.S)).toBe(LB(70))
})

// Until a backup too has the server choose the unit (#502), it chooses one by itself, and so does an app from before.
describe('a unit chosen by a device itself', () => {
  const backupOf = (S, to) => {
    const copy = JSON.parse(JSON.stringify(convertStateUnit(S, to)))
    delete copy.active
    delete copy.unitSet
    return copy
  }

  it.each([[true, LB], [false, kg => kg]])('read between its two writes (converted: %j): this copy waits for the second', async (convert, inLb) => {
    await a.update(S => { S.active = workout('run', 70) })
    const S = server.doc(), at = clock
    server.sendFrom(server.seen(), { ...S, unit: 'lb' }, at)
    const { answer } = a
    let first = true
    a.answer = async (...x) => {
      const got = await answer(...x)
      if (first) server.sendFrom(server.seen(), { ...S, unit: 'lb', unitSet: { at, convert } }, at)
      first = false
      return got
    }
    await a.pull()
    expect([a.S.unit, weightOf(a.S, 'w1'), running(a.S)]).toEqual(['lb', inLb(100), inLb(70)])
    later()
    expect(weightOf(await settle(), 'w1')).toBe(inLb(100))
  })

  it('a backup in kg here loses to a later one in lb there, whose unit says an earlier time: all of it goes over', async () => {
    a.link = 'down'
    const { answer } = b
    let land, push
    b.answer = async (path, opts) => {
      const got = await answer(path, opts)
      if (opts?.method === 'POST' && !land) await new Promise(resolve => { land = resolve })
      return got
    }
    await b.on(s => { s.update(S => { S.restSec = 45 }); push = s.pushState() })
    later()
    await b.on(s => { s.importBackup(backupOf(b.S, 'lb')); void s.pushState() })
    later(600_000)
    await a.on(s => { s.importBackup(backupOf(a.S, 'kg')) })
    await a.update(S => { S.workouts.push(workout('w3', 80, 'mine', '2026-12-03')); S.active = workout('run', 70) })
    later(600_000)
    await b.update(S => { S.restSec = 60 })
    await b.on(async () => { land(); await push })
    await b.push()
    await b.pull()
    later()
    const doc = await settle()
    expect([doc.unit, ...['w1', 'w2', 'w3'].map(id => weightOf(doc, id))]).toEqual(['lb', LB(100), LB(60), LB(80)])
    expect(running(a.S)).toBe(LB(70))
  })

  it.each([[true, 90.75], [false, 200]])('a backup not sent yet, and switched there since (converted: %j): the running workout as all the rest', async (convert, w) => {
    await a.setUnit('lb', { convert: false })
    later()
    await settle()
    a.link = 'down'
    await a.update(S => { S.active = workout('run', 200) })
    later()
    await a.on(s => { s.importBackup(backupOf(a.S, 'lb')) })
    later()
    await b.setUnit('kg', { convert })
    later()
    a.link = 'up'
    await a.pull()
    expect([a.S.unit, running(a.S)]).toEqual(['kg', w])
    expect(running((await settle(), a.S))).toBe(w)
  })

  it.each([[true, LB], [false, kg => kg]])('by the version before without a connection, not sent when the app was updated (converted: %j)', async (convert, inLb) => {
    a.link = 'down'
    await a.update(S => { S.active = workout('run', 70) })
    await a.on(() => {
      const S = JSON.parse(localStorage.getItem('gym_state_v1'))
      const next = { ...(convert ? convertStateUnit(S, 'lb') : { ...S, unit: 'lb' }), unitSet: { at: clock, convert }, _ts: clock }
      const recs = JSON.parse(localStorage.getItem('gym_records'))
      recs.edits = { 'setting:unit': { at: clock, h: hashOf('lb') }, 'setting:unitSet': { at: clock, h: hashOf(next.unitSet) } }
      if (convert) for (const w of next.workouts) recs.edits['workout:' + w.id] = { at: 0, h: hashOf(w) }
      localStorage.setItem('gym_state_v1', JSON.stringify(next))
      localStorage.setItem('gym_records', JSON.stringify(recs))
    })
    await a.restart()
    later()
    await b.update(edit('w2', 'theirs', 65))
    await b.push()
    const doc = await settle()
    expect([doc.unit, noteOf(doc, 'w2'), weightOf(doc, 'w1'), weightOf(doc, 'w2')]).toEqual(['lb', 'theirs', inLb(100), inLb(65)])
    expect(running(a.S)).toBe(inLb(70))
  })
})
