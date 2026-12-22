// @vitest-environment happy-dom

/* The server is put back to an earlier backup (#502, lib/put-back.ts): each device notices, and sends back what the
   server lost, deletions included; what was written there after the restore stays. Both devices are real stores
   (two-devices.test-helper.js). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast, stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertWeight } from '@forklift/core/units'
import { twoDevices } from './two-devices.test-helper.js'
import { putSave, savedRecs } from '../test/utils/saved.ts'

const ME = { id: 'me', name: 'Olga' }
const workout = (id, w, note = '', d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
const LB = kg => convertWeight(kg, 'kg', 'lb')
const find = (S, id) => S.workouts.find(w => w.id === id)
const weightOf = (S, id) => find(S, id)?.entries[0].sets[0].w
const note = (id, text) => S => { find(S, id).note = text }
const add = (...ws) => S => { S.workouts.push(...ws) }
const remove = id => S => { S.workouts = S.workouts.filter(w => w.id !== id) }
const notes = S => S.workouts.map(w => [w.id, w.note]).sort()

let clock, devices, a, b, server
const later = (ms = 10_000) => { clock += ms }
const said = () => toast.mock.calls.map(c => c[0]).filter(m => /put back/.test(m))
const BACK = n => `Your server was put back to an earlier copy. This browser sent back ${n} change${n === 1 ? '' : 's'}.`
/** A device edits, sends it and hears what else there is. */
const edit = async (d, ...muts) => { await d.update(S => { for (const m of muts) m(S) }); await d.push(); later(); await d.pull(); later() }
/** An assistant writes on the server. */
const assistant = mut => { const S = server.doc(); mut(S); server.write(S, clock); later() }
const sync = async (...ds) => { for (const d of ds) { await d.pull(); later(1000) } }

/** As an app from before the server's starts left it. */
const forgetHeard = () => {
  const { heard: _, ...r } = savedRecs()
  putSave({ sync: r })
}

async function settled(...ds) {
  await sync(...ds, ...ds)
  const doc = server.doc()
  for (const d of ds) {
    expect(await d.on(s => s.unsyncedChanges())).toEqual({ owed: false, count: 0 })
    expect([d.S.unit, d.S.restSec, d.S.workouts]).toEqual([doc.unit, doc.restSec, doc.workouts])
  }
  const sent = server.sent().length
  await sync(...ds)
  expect(server.sent().length).toBe(sent)
  return doc
}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // a push waits to be asked for
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  toast.mockClear()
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

describe('what the server lost goes back', () => {
  it('a new, an edited and a deleted workout; an assistant’s writes after the restore stay', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), note('w1', 'edited'), remove('w3'))
    server.putBack(backup)
    assistant(S => { note('w2', 'assistant')(S); add(workout('w5', 40, 'assistant too', '2026-12-05'))(S) })
    const doc = await settled(a)
    expect(notes(doc)).toEqual([['w1', 'edited'], ['w2', 'assistant'], ['w4', 'new'], ['w5', 'assistant too']])
    expect(said()).toEqual([BACK(3)])
    await a.restart()
    await settled(a)
    expect(said()).toHaveLength(1)
  })

  it('one the assistant changed after the restore stays as the assistant left it, though edited here before', async () => {
    const backup = server.backup()
    await edit(a, note('w1', 'edited'), note('w2', 'edited too'), remove('w3'))
    server.putBack(backup)
    assistant(S => { note('w1', 'assistant')(S); note('w3', 'assistant')(S) })
    expect(notes(await settled(a))).toEqual([['w1', 'assistant'], ['w2', 'edited too'], ['w3', 'assistant']])
    expect(said()).toEqual([BACK(1)])
  })

  it('a push that comes first writes nothing on versions that are gone', async () => {
    const backup = server.backup()
    await edit(a, note('w1', 'edited'))
    server.putBack(backup)
    assistant(note('w1', 'assistant')) // the very version the device knows
    await a.update(note('w2', 'edited since'))
    await a.push()
    expect(notes(await settled(a))).toEqual([['w1', 'assistant'], ['w2', 'edited since'], ['w3', 'third']])
    expect(said()).toEqual(['Your server was put back to an earlier copy. This browser had nothing to send back.'])
  })

  it('sent just before the app was closed, with no pull after it', async () => {
    const backup = server.backup()
    await a.update(S => { add(workout('w4', 70, 'new', '2026-12-04'))(S); note('w1', 'edited')(S) })
    await a.push()
    later()
    server.putBack(backup)
    await a.restart()
    expect(notes(await settled(a))).toEqual([['w1', 'edited'], ['w2', 'other'], ['w3', 'third'], ['w4', 'new']])
    expect(said()).toEqual([BACK(2)])
  })

  it('an edit sent after the last pull wins over the one before it, which the backup has', async () => {
    await a.update(note('w1', 'one'))
    await a.push()
    later()
    const backup = server.backup()
    await a.update(note('w1', 'two'))
    await a.push()
    later()
    server.putBack(backup)
    expect(find(await settled(a), 'w1').note).toBe('two')
  })

  it('a backup from before the server noted its starts', async () => {
    const backup = { ...server.backup(), starts: [] }
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    server.putBack(backup)
    assistant(add(workout('w5', 40, 'assistant', '2026-12-05')))
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w4', 'new'], ['w5', 'assistant']])
    expect(said()).toEqual([BACK(2)])
  })

  it('a server with nothing on it any more', async () => {
    server.putBack({ seq: 0, recs: [], answers: [], starts: [] })
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w3', 'third']])
    expect(said()).toHaveLength(1)
  })

  it('noticed later, when the server has written more than it lost and was started again', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')))
    server.putBack(backup)
    for (let i = 0; i < 5; i++) assistant(note('w2', 'assistant ' + i))
    server.restart()
    assistant(note('w2', 'assistant'))
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'assistant'], ['w3', 'third'], ['w4', 'new']])
  })

  it('answered in several pages, and put back between two of them', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    server.page = 7
    server.putBack(backup)
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w4', 'new']])

    for (let i = 0; i < 20; i++) assistant(S => { S.exNotes = { ...S.exNotes, ['x' + i]: 'n' } })
    const { answer } = a
    let pages = 0
    a.answer = (path, opts) => { if (++pages === 2) server.putBack(backup); return answer(path, opts) }
    await a.pull()
    a.answer = answer
    expect(pages).toBeGreaterThan(2)
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w4', 'new']])
  })

  it('put back between the answer to a push and the pull that one asks for, by a server started again before it', async () => {
    const backup = server.backup()
    server.restart()
    await a.update(S => { note('w1', 'here')(S); add(workout('w4', 70, 'new', '2026-12-04'))(S) })
    later()
    await edit(b, note('w1', 'there')) // the later one: the push of `a` has to pull it
    const { answer } = a
    a.answer = async (path, opts) => {
      const got = await answer(path, opts)
      if (opts?.method === 'POST') { a.answer = answer; server.putBack(backup) }
      return got
    }
    await a.push()
    later()
    const doc = await settled(a, b)
    expect(notes(doc)).toEqual([['w1', 'there'], ['w2', 'other'], ['w3', 'third'], ['w4', 'new']])
  })

  it('put back once more before everything was sent', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')))
    server.putBack(backup)
    const { answer } = a
    a.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return answer(path, opts) }
    await a.pull()
    a.answer = answer
    server.putBack(backup)
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w3', 'third'], ['w4', 'new']])
    expect(said()).toEqual([BACK(1)])
  })
})

describe('the app stopped halfway', () => {
  it.each(['down', 'deaf'])('before the answer to what it sends back (%s): the next start goes on, and says it once', async link => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    server.putBack(backup)
    const { answer } = a
    a.answer = async (path, opts) => {
      if (opts?.method !== 'POST') return answer(path, opts)
      if (link === 'deaf') await answer(path, opts)
      throw new Error('offline')
    }
    await a.pull()
    expect(said()).toEqual([])
    expect((await a.on(s => s.unsyncedChanges())).count).toBe(2)
    await a.restart()
    a.answer = answer
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w4', 'new']])
    expect(said()).toEqual([BACK(2)])
  })

  it('after the copy was saved, before what the sync knows was', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    server.putBack(backup)
    assistant(add(workout('w5', 40, 'assistant', '2026-12-05')))
    const was = await a.on(() => JSON.stringify(savedRecs()))
    a.answer = (answer => (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return answer(path, opts) })(a.answer)
    await a.pull()
    expect(find(a.S, 'w5')).toBeTruthy()
    await a.on(() => putSave({ sync: JSON.parse(was) }))
    await a.restart()
    a.answer = b.answer
    a.answer = async (path, opts) => ({ ...await devices.reach(path, opts) })
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w4', 'new'], ['w5', 'assistant']])
  })
})

describe('a second device', () => {
  it('that comes later finds it all there, and brings what only it had', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), note('w1', 'edited'))
    await sync(b)
    await edit(b, remove('w3'), note('w1', 'edited later'), add(workout('w6', 30, 'only b', '2026-12-06')))
    server.putBack(backup)
    await sync(a)
    const doc = await settled(a, b)
    expect(notes(doc)).toEqual([['w1', 'edited later'], ['w2', 'other'], ['w4', 'new'], ['w6', 'only b']])
    await settled(b, a)
  })

  it('does not delete what the first one logged without a connection, before the restore', async () => {
    const backup = server.backup()
    a.link = 'down'
    await a.update(add(workout('w4', 70, 'offline', '2026-12-04')))
    later()
    await edit(b, note('w2', 'edited'))
    server.putBack(backup)
    a.link = 'up'
    await sync(a, b)
    expect(notes(await settled(a, b))).toEqual([['w1', 'first'], ['w2', 'edited'], ['w3', 'third'], ['w4', 'offline']])
  })

  it('does not take an older version for the later one', async () => {
    const backup = server.backup()
    await a.update(note('w1', 'edited'))
    await a.push() // no pull after it
    later()
    server.putBack(backup)
    await sync(b, a)
    expect(find(await settled(a, b), 'w1').note).toBe('edited')
  })
})

describe('signing out', () => {
  const signIn = d => d.on(async s => { s.setUser(ME, { adopt: true }); await s.adoptProfile(async () => true) })

  it('right after a restore, before anything was sent: it goes back first', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')))
    server.putBack(backup)
    server.route('/api/logout', () => ({ ok: true }))
    expect(await a.on(s => s.signOut())).toEqual({ owed: false })
    expect(notes(server.doc())).toContainEqual(['w4', 'new'])
  })

  it('and it cannot be sent: the sign-out says so, and the copy kept goes on from there', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    server.putBack(backup)
    const { answer } = a
    a.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return answer(path, opts) }
    expect(await a.on(s => s.signOut())).toEqual({ owed: true, count: 2 })
    expect(await a.on(s => s.signOut({ force: true }))).toMatchObject({ owed: true, stashed: true })
    a.answer = answer
    later()
    assistant(note('w2', 'assistant'))
    await signIn(a)
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'assistant'], ['w4', 'new']])
  })

  it('a copy kept before the restore, deletions included', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')), remove('w3'))
    a.link = 'down'
    await a.update(note('w1', 'not sent'))
    await a.on(s => s.signOut({ force: true }))
    a.link = 'up'
    later()
    server.putBack(backup)
    assistant(note('w2', 'assistant'))
    await signIn(a)
    expect(notes(await settled(a))).toEqual([['w1', 'not sent'], ['w2', 'assistant'], ['w4', 'new']])
  })

  it('another account in between, after the session ended with nothing to send', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')))
    server.putBack(backup)
    await a.on(s => { s.setUser(null) })
    await a.on(s => { s.setUser({ id: 'other', name: 'Bo' }) })
    await a.on(s => { s.setUser(null) })
    await signIn(a)
    expect(notes(await settled(a))).toEqual([['w1', 'first'], ['w2', 'other'], ['w3', 'third'], ['w4', 'new']])
  })
})

describe('what is not this device’s to say', () => {
  it('a record another device changed in time for the backup, though this one looked at the server later', async () => {
    b.link = 'down'
    await b.update(note('w2', 'made offline'))
    later()
    await a.pull()
    later()
    b.link = 'up'
    await b.push()
    later()
    const backup = server.backup()
    await a.update(note('w1', 'edited'))
    await a.push()
    later()
    server.putBack(backup)
    expect(notes(await settled(a, b))).toEqual([['w1', 'edited'], ['w2', 'made offline'], ['w3', 'third']])
    expect(said()).toEqual([BACK(1)])
  })

  it('a record written below its cursor, on a server put back before it could say so', async () => {
    const backup = server.backup()
    await edit(a, note('w1', 'one'), note('w2', 'two'), add(workout('w4', 70, 'new', '2026-12-04')))
    await a.on(forgetHeard)
    server.putBack({ ...backup, starts: [] })
    assistant(add(workout('w5', 40, 'assistant', '2026-12-05')))
    await a.restart()
    await sync(a)
    expect(weightOf(a.S, 'w5')).toBe(40)
    server.restart()
    await sync(a, a)
    expect(weightOf(server.doc(), 'w5')).toBe(40)
    expect(said()).toEqual([])
  })
})

it('an edit undone before the send goes back all the same', async () => {
  const backup = server.backup()
  await edit(a, note('w1', 'edited'), add(workout('w4', 70, 'new', '2026-12-04')))
  server.putBack(backup)
  const { answer } = a
  a.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return answer(path, opts) }
  await a.pull()
  await a.on(() => { // closed before the first of it was on its way
    putSave({ sync: { ...savedRecs(), inflight: null } })
  })
  await a.restart()
  await a.update(S => { note('w1', 'changed my mind')(S); note('w4', 'changed my mind')(S) })
  later()
  await a.update(S => { note('w1', 'edited')(S); note('w4', 'new')(S) })
  a.answer = answer
  expect(notes(await settled(a))).toEqual([['w1', 'edited'], ['w2', 'other'], ['w3', 'third'], ['w4', 'new']])
})

it('a pull answered before the restore, that arrives after the push that heard of it, says nothing any more', async () => {
  const backup = server.backup()
  await edit(a, note('w1', 'edited'), add(workout('w4', 70, 'new', '2026-12-04')))
  await b.update(note('w3', 'lost with the server'))
  await b.push()
  later()
  const { answer } = a
  let arrive
  a.answer = async (path, opts) => { const got = await answer(path, opts); await new Promise(r => { arrive = r }); return got }
  await a.on(s => { void s.pullState() })
  a.answer = answer
  server.putBack(backup)
  await a.update(note('w2', 'edited since'))
  await a.push()
  later()
  await a.on(() => { arrive() })
  expect(notes(await settled(a))).toEqual([['w1', 'edited'], ['w2', 'edited since'], ['w3', 'third'], ['w4', 'new']])
})

describe('no false alarm', () => {
  const quiet = async (...ds) => {
    const sent = server.sent().length
    const pulls = server.pulls.length
    await settled(...ds)
    expect(said()).toEqual([])
    expect(server.sent().length).toBe(sent)
    expect(server.pulls.slice(pulls)).not.toContain(0)
  }

  it('an ordinary restart, whatever comes first after it', async () => {
    await edit(a, note('w1', 'edited'))
    server.restart()
    await quiet(a, b)
    server.restart()
    await a.update(note('w1', 'again'))
    await a.push()
    later()
    await quiet(a)
    server.restart()
    server.restart()
    assistant(note('w2', 'assistant'))
    await a.update(note('w1', 'and again'))
    await a.push()
    await quiet(a, b)
    expect(find(server.doc(), 'w1').note).toBe('and again')
  })

  it('a pull answered before a restart, that arrives after the push that heard of it', async () => {
    const { answer } = a
    let let_in
    a.answer = async (path, opts) => { const got = await answer(path, opts); await new Promise(r => { let_in = r }); return got }
    void a.on(s => { void s.pullState() })
    await a.on(() => {})
    a.answer = answer
    server.restart()
    await a.update(note('w1', 'edited'))
    // pushState waits for no pull under way
    await a.push()
    later()
    await a.on(() => { let_in() })
    await quiet(a)
    expect(find(server.doc(), 'w1').note).toBe('edited')
  })

  it('the first pull after the update, with nothing heard so far', async () => {
    await edit(a, note('w1', 'edited'))
    await a.on(forgetHeard)
    await a.restart()
    server.restart()
    const pulls = server.pulls.length
    await a.pull()
    expect(server.pulls.slice(pulls).filter(since => since === 0)).toHaveLength(1) // everything, this once
    await quiet(a)
    expect((await a.recs()).heard.start).toBeTruthy()
  })
})

describe('the unit', () => {
  it('a server put back to before a switch goes over to it again', async () => {
    const backup = server.backup()
    await a.setUnit('lb')
    await a.push()
    later()
    await sync(a)
    server.putBack(backup)
    assistant(add(workout('w5', 40, 'assistant', '2026-12-05'))) // in kg
    const doc = await settled(a, b)
    expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w5')]).toEqual(['lb', LB(100), LB(40)])
  })

  it('switched on the server after the restore: this copy goes over to it', async () => {
    const backup = server.backup()
    await edit(a, add(workout('w4', 70, 'new', '2026-12-04')))
    server.putBack(backup)
    b.link = 'up'
    await b.setUnit('lb')
    await b.push()
    later()
    const doc = await settled(a, b)
    expect([doc.unit, weightOf(doc, 'w1'), weightOf(doc, 'w4')]).toEqual(['lb', LB(100), LB(70)])
  })
})
