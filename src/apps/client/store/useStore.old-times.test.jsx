// @vitest-environment happy-dom

/* The versions up to v0.69 did not note when the server's records were last edited (store/profile/old-recs.ts). Until this
   one has read everything once, a time it has of one is only the latest it can be: nothing goes out with it, or an edit
   made elsewhere before that, and sent after it, would be written over. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { hashOf } from '../lib/set-aside.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, savedRecs, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d, more) => ({ id, d, start: 1, end: 2, entries: [], ...more })
const routine = id => ({ id, name: id, ex: [] })
const store = () => useStore.getState()
const notes = S => S.workouts.map(w => w.note)
const ids = S => S.workouts.map(w => w.id)
const names = S => S.routines.map(r => r.name)
const aside = () => store().setAsideList().pieces.map(p => [p.key, p.data.note])
const SEC = 1000
const HEARD = 50 * SEC // ago: when the old version last heard of the server

let server, now
beforeEach(() => {
  localStorage.clear()
  api.mockReset()
  now = Date.now()
  server = recordServer(api, {
    ...clone(DEF), unit: 'kg',
    workouts: [workout('w1', '2026-12-01'), workout('w2', '2026-12-02')],
    routines: ['a', 'b', 'c'].map(routine),
  })
})

/** What a device with the old version had, in step but for `change`, and what it knew of the sync. */
function before(change = () => {}) {
  const S = server.doc()
  const sync = server.inStepBefore('u1')
  sync.heard.at = now - HEARD
  change(S, sync)
  return { S, sync }
}
const edited = ago => (S, sync) => {
  S.workouts[1].note = 'mine'
  sync.edits = { 'workout:w2': { at: now - ago, h: hashOf(S.workouts[1]) } }
}
/** Edited elsewhere so long ago, and only sent now. */
function elsewhere(change, ago) {
  const S = server.doc()
  change(S)
  server.write(S, now - ago)
}
async function update(had) {
  await reopen({ v: 1, owner: 'u1', user: { id: 'u1' }, ...had })
  useStore.setState({ user: { id: 'u1' }, ready: true })
}
async function signInWithKept({ S, sync }) {
  const kept = { server: location.origin, uid: 'u1', name: 'x', at: 1, state: S, sync }
  await reopen({ owner: '', stashes: { [location.origin + '|u1']: kept } })
  store().setUser({ id: 'u1' }, { adopt: true })
  useStore.setState({ ready: true })
  await store().adoptProfile(null)
}
async function sync() {
  for (let i = 0; i < 3; i++) await store().pushState()
  expect(savedRecs().pending).toEqual({})
}

describe('after the update', () => {
  it('an edit from before it that loses is kept, also one older than the last answer', async () => {
    const had = before(edited(60 * SEC))
    elsewhere(S => { S.workouts[1].note = 'theirs' }, 30 * SEC)
    await update(had)
    await sync()
    expect(notes(store().S)).toEqual([undefined, 'theirs'])
    expect(aside()).toEqual([['workout:w2', 'mine']])
  })

  it('and one that is later stands', async () => {
    const had = before(edited(20 * SEC))
    elsewhere(S => { S.workouts[1].note = 'theirs' }, 30 * SEC)
    await update(had)
    await sync()
    expect(notes(server.doc())).toEqual([undefined, 'mine'])
    expect(aside()).toEqual([])
  })

  it.each(['before the update', 'after it, without a connection'])('a routine only moved %s does not take back what was edited in it elsewhere', async when => {
    const move = S => { S.routines = [S.routines[2], S.routines[0], S.routines[1]] }
    const first = when === 'before the update'
    const had = before(first ? S => { move(S); S._ts = now - 40 * SEC } : undefined)
    elsewhere(S => { for (const r of S.routines) r.name = r.id + ' elsewhere' }, 70 * SEC)
    await update(had)
    if (!first) store().update(move)
    await sync()
    for (const S of [store().S, server.doc()]) expect(names(S)).toEqual(['c elsewhere', 'a elsewhere', 'b elsewhere'])
  })

  it('a workout only edited leaves the place it was given elsewhere', async () => {
    const had = before()
    elsewhere(S => { S.routines.reverse() }, 70 * SEC)
    await update(had)
    store().update(S => { S.routines[0].name = 'mine' })
    await sync()
    for (const S of [store().S, server.doc()]) expect(names(S)).toEqual(['c', 'b', 'mine'])
  })

  // v0.69 noted a setting without a value as sent, which no server keeps: seen on the emulator.
  it('what it took for sent and the server never had: nothing is read again for it at each start, and what there is of it goes there', async () => {
    const had = before((S, sync) => {
      S.workouts.push(workout('w3', '2026-12-03'))
      for (const [key, v] of [['setting:sessionTargets', null], ['workout:w3', S.workouts[2]]]) sync.known[key] = { v: 9, h: hashOf(v), o: v ? 2 : null }
    })
    await update(had)
    await sync()
    expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3'])
    expect(server.recs.has('setting:sessionTargets')).toBe(false)
    expect(Object.values(savedRecs().confirmed).some(c => c.guess)).toBe(false)
    const { cursor } = savedRecs()
    await reopen()
    useStore.setState({ user: { id: 'u1' }, ready: true })
    store().update(S => { S.restSec = 45 })
    await store().saveNow()
    expect(savedRecs().cursor).toBe(cursor)
  })

  it('a server put back meanwhile gets all of it again', async () => {
    const backup = server.backup()
    elsewhere(S => { S.workouts[0].note = 'since the backup'; S.workouts.push(workout('w3', '2026-12-03')) }, 60 * SEC)
    const had = before(S => { S.routines.reverse(); S._ts = now - 40 * SEC })
    server.putBack(backup)
    await update(had)
    await sync()
    for (const S of [store().S, server.doc()]) {
      expect(notes(S)).toEqual(['since the backup', undefined, undefined])
      expect(names(S)).toEqual(['c', 'b', 'a'])
    }
  })
})

describe('the copy kept at a sign-out by an old version', () => {
  it('gives back its edit, and nothing it had not edited', async () => {
    const had = before(edited(60 * SEC))
    elsewhere(S => { S.workouts[0].note = 'theirs' }, 70 * SEC)
    await signInWithKept(had)
    await sync()
    for (const S of [store().S, server.doc()]) expect(notes(S)).toEqual(['theirs', 'mine'])
    expect(aside()).toEqual([])
    expect(server.sent().map(e => e.id)).toEqual(['w2'])
  })

  it('an edit in it that lost is kept', async () => {
    const had = before(edited(60 * SEC))
    elsewhere(S => { S.workouts[1].note = 'theirs' }, 30 * SEC)
    await signInWithKept(had)
    await sync()
    expect(notes(store().S)).toEqual([undefined, 'theirs'])
    expect(aside()).toEqual([['workout:w2', 'mine']])
  })

  it('with nothing in it that waited sends nothing', async () => {
    const at = server.recs.get('workout:w1').at
    await signInWithKept(before())
    await sync()
    expect(server.sent()).toEqual([])
    expect(server.recs.get('workout:w1').at).toBe(at)
  })
})
