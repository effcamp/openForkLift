// @vitest-environment happy-dom

/* The list of edits (lib/edit-list.ts) in the store: what gets on it, what the server may say of it, and what becomes of
   an edit that is not to be (docs/design/SYNC.md, "On the device"). */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, savedRecs, useStore } from '../test/utils/saved.ts'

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
