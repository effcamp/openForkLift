// @vitest-environment happy-dom

/* The list of edits (lib/edit-list.ts) in the store: what gets on it, what the server may say of it, and what becomes of
   an edit that is not to be (docs/design/SYNC.md, "On the device"). */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast, stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { putSave, reopen, saved, savedRecs, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d = '2026-12-01', more) => ({ id, d, start: 1, end: 2, entries: [], ...more })
const store = () => useStore.getState()
const ids = S => S.workouts.map(w => w.id)
const note = S => S.workouts[0].note
const edit = text => store().update(S => { S.workouts[0].note = text })
const aside = () => store().setAsideList().pieces
const said = () => toast.mock.calls.map(([text]) => (typeof text === 'function' ? text() : text))

let server
/** This device in step with a server that has `more`. */
async function start(more, part = {}) {
  server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [workout('w1'), workout('w2', '2026-12-02')], ...more })
  server.markInStep('u1')
  await reopen({ user: { id: 'u1' }, ...part })
  useStore.setState({ user: { id: 'u1' }, ready: true })
}
beforeEach(() => {
  localStorage.clear()
  toast.mockReset()
  api.mockReset()
})

describe('what gets on the list', () => {
  it('only an edit: a workout that is missing in the copy for whatever reason is not deleted', async () => {
    server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [workout('w1'), workout('w2', '2026-12-02')] })
    const S = { ...server.doc(), workouts: [workout('w1')] }
    await start({}, { S })
    expect(ids(store().S)).toEqual(['w1'])
    edit('mine')
    store().update(s => { s.workouts.push(workout('w3', '2026-12-03')) })
    await store().pushState()
    expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3'])
    expect(server.sent().some(e => e.deleted)).toBe(false)
  })

  it('a change that is on no list fails the test it is made in', async () => {
    await start()
    edit('noted')
    expect(await store().saveNow()).toBe(true)
    useStore.setState({ S: { ...store().S, restSec: 12 } })
    await expect(store().saveNow()).rejects.toThrow('noted nowhere as an edit: setting:restSec')
  })

  // A workout without a target leaves `sessionTargets` undefined (#502): the app sent that as a setting that holds null,
  // and deleted it with the sync after.
  it('a field with nothing in it is not sent as null, and what was in it is deleted at once', async () => {
    await start({ sessionTargets: { t1: { d: '2026-12-01' } } })
    store().update(S => { S.sessionTargets = undefined })
    await store().pushState()
    expect(server.sent()).toEqual([{ kind: 'map_entry', id: 'sessionTargets:t1', at: expect.any(Number), deleted: true }])
    store().update(S => { S.sessionTargets = undefined; S.workouts.push(workout('w3', '2026-12-03')) })
    await store().pushState()
    expect(server.posts.at(-1).map(e => e.id)).toEqual(['w3'])
    expect(server.recs.has('setting:sessionTargets')).toBe(false)
  })
})

describe('an edit that is not to be', () => {
  it('for a later one elsewhere: that one stands, and this one is kept under Settings, which is said once', async () => {
    await start()
    edit('mine')
    const S = server.doc()
    S.workouts[0].note = 'theirs'
    server.write(S, Date.now() + 5000)
    await store().pushState()
    expect([note(store().S), note(server.doc())]).toEqual(['theirs', 'theirs'])
    expect(aside()).toMatchObject([{ from: 'lost', key: 'workout:w1', data: { id: 'w1', note: 'mine' } }])
    await vi.waitFor(() => expect(said()).toHaveLength(1))
    expect(said()).toEqual([expect.stringContaining('Yours is kept in Settings, Data & backup')])
    expect(savedRecs().pending).toEqual({})
    await store().pullState()
    expect(said()).toHaveLength(1)
  })

  it('for a deletion elsewhere as well, and one of the same words is not', async () => {
    await start()
    edit('mine')
    server.write({ ...server.doc(), workouts: [workout('w2', '2026-12-02')] }, Date.now() + 5000)
    await store().pushState()
    expect(ids(store().S)).toEqual(['w2'])
    expect(aside().map(p => p.data.note)).toEqual(['mine'])

    store().update(S => { S.restSec = 45 })
    server.write({ ...server.doc(), restSec: 45 }, Date.now() + 5000)
    await store().pushState()
    expect(aside()).toHaveLength(1)
  })

  it('for a server that cannot take it: it is kept too, the others get there, and it is not sent for ever', async () => {
    await start()
    const answer = api.getMockImplementation()
    api.mockImplementation(async (path, opts) => {
      if (path !== '/api/gym/exchange') return answer(path, opts)
      const body = JSON.parse(opts.body)
      const no = body.edits.filter(e => e.id === 'w1')
      const a = await answer(path, { ...opts, body: JSON.stringify({ ...body, edits: body.edits.filter(e => e.id !== 'w1') }) })
      return { ...a, refused: no.map(({ kind, id }) => ({ kind, id, error: 'no such thing' })) }
    })
    edit('mine')
    store().update(S => { S.restSec = 45 })
    await store().pushState()
    expect(server.doc().restSec).toBe(45)
    expect(aside()).toMatchObject([{ from: 'lost', key: 'workout:w1', why: 'no such thing', data: { note: 'mine' } }])
    await vi.waitFor(() => expect(said()).toHaveLength(1))
    expect(said()).toEqual([expect.stringContaining('The server could not take a change made here')])
    expect(store().sync.status).toBe('ok')
    const calls = server.calls.length
    await store().pushState()
    expect(server.calls.slice(calls).flatMap(c => c.edits)).toEqual([])
    expect(note(store().S)).toBe('mine') // here it stays, until it is edited anew
  })
})

it('an edit with a time ahead of the server gets the time it can have, and goes again at once', async () => {
  await start()
  const ahead = Date.now() + 3_600_000
  vi.spyOn(Date, 'now').mockReturnValue(ahead)
  edit('mine')
  vi.restoreAllMocks()
  await store().pushState()
  expect(server.sent().filter(e => e.id === 'w1').map(e => e.at > Date.now())).toEqual([true, false])
  expect(note(server.doc())).toBe('mine')
  expect(savedRecs()).toMatchObject({ pending: {}, confirmed: { 'workout:w1': { at: server.recs.get('workout:w1').at } } })
})

it('more than one request takes is sent in smaller parts, until all of it is there', async () => {
  await start()
  const answer = api.getMockImplementation()
  const sizes = []
  api.mockImplementation(async (path, opts) => {
    const { edits } = JSON.parse(opts.body)
    sizes.push(edits.length)
    if (edits.length > 3) throw Object.assign(new Error('Too large'), { status: 413 })
    return answer(path, opts)
  })
  store().update(S => { for (let i = 0; i < 10; i++) S.workouts.push(workout('n' + i, '2026-12-05')) })
  await store().pushState()
  expect(server.doc().workouts).toHaveLength(12)
  expect(sizes.slice(0, 3)).toEqual([10, 5, 3])
  expect(store().sync.status).toBe('ok')
})

it('two devices that log at once give their workouts one place: both show the same order, and nothing more is sent for it', async () => {
  await start()
  store().update(S => { S.workouts.push(workout('b', '2026-12-05')) })
  server.write({ ...server.doc(), workouts: [...server.doc().workouts, workout('a', '2026-12-05')] })
  expect(server.recs.get('workout:a').ord).toBe(2)
  await store().pushState()
  expect(server.recs.get('workout:b').ord).toBe(2)
  expect(ids(store().S)).toEqual(['w1', 'w2', 'a', 'b'])
  expect(ids(server.doc())).toEqual(['w1', 'w2', 'a', 'b'])
  await store().pullState()
  expect(server.sent().map(e => e.id)).toEqual(['b'])
})

const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const inThree = async () => { for (let i = 0; i < 3; i++) await store().pushState() }
/** Another device writes what `change` makes of the server's profile, at `at`. */
function elsewhere(change, at = Date.now()) {
  const S = server.doc()
  change(S)
  server.write(S, at)
}

it('an edit that lost is kept also when the server is to switch the unit first', async () => {
  await start()
  const backup = server.doc()
  backup.workouts[0].note = 'from the backup'
  store().importBackup(backup) // no connection was there to look first: it chooses the unit anew
  edit('mine')
  elsewhere(S => { S.workouts[0].note = 'theirs' }, Date.now() + 5000)
  await inThree()
  expect(note(store().S)).toBe('theirs')
  expect(aside().map(p => p.data.note)).toEqual(['mine'])
  expect(savedRecs().pending).toEqual({})
})

describe('a server put back, by a clock that runs otherwise than before', () => {
  it('what it had from the time ahead gets the time it can have, once', async () => {
    await start()
    const b = server.backup()
    elsewhere(S => { S.workouts[0].note = 'when its clock was ahead'; S.workouts.push(workout('w3', '2026-12-03')) }, Date.now() + 86_400_000)
    await store().pullState()
    server.putBack(b)
    const calls = server.calls.length
    await store().pushState()
    expect(server.calls.length - calls).toBeLessThan(5)
    expect(note(server.doc())).toBe('when its clock was ahead')
    expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3'])
    expect(savedRecs().pending).toEqual({})
    expect(store().sync.status).toBe('ok')
  })

  it('also with both clocks put right since', async () => {
    await start()
    const b = server.backup()
    store().update(S => { S.workouts.push(workout('w3', '2026-12-03')) })
    await store().pushState()
    server.putBack(b)
    const real = Date.now
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() - 86_400_000)
    await store().pushState()
    clock.mockRestore()
    expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3'])
    expect(savedRecs().pending).toEqual({})
  })
})

it('a workout that is too large by itself holds up nothing else, and is said', async () => {
  await start()
  const answer = api.getMockImplementation()
  let max = 5000
  api.mockImplementation(async (p, o) => {
    if (o.body.length > max) throw Object.assign(new Error('too large'), { status: 413 })
    return answer(p, o)
  })
  edit('x'.repeat(6000))
  store().update(S => { S.workouts.push(workout('w3', '2026-12-03')) })
  elsewhere(S => { S.workouts.push(workout('w4', '2026-12-04')) })
  await store().pushState()
  expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3', 'w4'])
  expect(ids(store().S)).toEqual(['w1', 'w2', 'w3', 'w4'])
  expect(Object.keys(savedRecs().pending)).toEqual(['workout:w1'])
  expect(store().sync.status).not.toBe('ok')
  await vi.waitFor(() => expect(said().filter(t => /too large/.test(t))).toHaveLength(1))
  max = Infinity
  await store().pushState()
  expect(note(server.doc())).toHaveLength(6000)
  expect(store().sync.status).toBe('ok')
})

it('the tour begins while a sync is in the middle: nothing of its practice is sent', async () => {
  await start()
  const answer = api.getMockImplementation()
  let go
  api.mockImplementationOnce(async () => {
    await new Promise(r => { go = r })
    throw Object.assign(new Error('too large'), { status: 413 })
  })
  edit('mine')
  store().update(S => { S.restSec = 45 })
  void store().pushState()
  await flush()
  api.mockImplementation(answer)
  store().enterTourSandbox(S => { S.workouts[0].note = 'practice' })
  go()
  await flush()
  expect(server.sent()).toEqual([])
  store().leaveTourSandbox()
  await inThree()
  expect(note(server.doc())).toBe('mine')
  expect(note(store().S)).toBe('mine')
  expect(server.doc().restSec).toBe(45)
})

describe('a replace of everything', () => {
  it('a reset takes with it what this version could not read', async () => {
    await start()
    server.recs.set('workout:bad', { ...clone(server.recs.get('workout:w1')), id: 'bad', data: 'of a later version', seq: server.cursor() })
    await reopen({ S: null, sync: null })
    useStore.setState({ user: { id: 'u1' }, ready: true })
    await store().pullState()
    expect(savedRecs().confirmed['workout:bad'].unread).toBe(true)
    store().resetEverything()
    await inThree()
    expect([...server.recs.values()].filter(r => r.kind === 'workout').map(r => [r.id, r.deleted])).toEqual([['w1', true], ['w2', true], ['bad', true]])
  })

  it('and a backup too, but not when it is merged in', async () => {
    for (const merge of [true, false]) {
      await start()
      server.recs.set('workout:bad', { ...clone(server.recs.get('workout:w1')), id: 'bad', data: 'of a later version', seq: server.cursor() })
      await reopen({ S: null, sync: null })
      useStore.setState({ user: { id: 'u1' }, ready: true })
      await store().pullState()
      const backup = server.doc()
      backup.workouts = [workout('w1')]
      const asked = await store().importConflict(backup)
      store().importBackup(backup, { merge, asked })
      await inThree()
      expect(server.recs.get('workout:bad').deleted).toBe(!merge)
      localStorage.clear()
    }
  })

  it('a backup stands over what was sent while its question was open, and not over what came from elsewhere', async () => {
    await start({ restSec: 90 })
    const backup = server.doc()
    store().update(S => { S.restSec = 45 })
    const asked = await store().importConflict(backup)
    await store().pushState()
    elsewhere(S => { S.workouts.push(workout('w3', '2026-12-03')) })
    await store().pullState()
    store().importBackup(backup, { asked })
    await inThree()
    for (const S of [store().S, server.doc()]) {
      expect(S.restSec).toBe(90)
      expect(ids(S)).toEqual(['w1', 'w2', 'w3'])
    }
  })
})

it('a phone stopped right after an edit lost still has it, though the storage was not written yet', async () => {
  await start()
  const lately = [{ at: Date.now(), owner: 'u1', key: 'workout:w1', why: 'a later change elsewhere', data: workout('w1', '2026-12-01', { note: 'mine' }) }]
  for (let i = 0; i < 2; i++) {
    putSave({ lately })
    await reopen()
    expect(aside().map(p => p.data.note)).toEqual(['mine'])
  }
  edit('later')
  await flush()
  expect(saved().lately).toBeUndefined()
})
