// @vitest-environment happy-dom

/* Signing in and signing out (#502, step 7a): every answer there is, what becomes of what only this device has, and the
   same with the app stopped at every save on the way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ ask: null }))
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: more => h.ask(more) })) // the question asked again after a restart

import { api } from '../lib/api.ts'
import { SAVE, reopen, saved, useStore } from '../test/utils/saved.ts'
import { listSetAside } from '../lib/set-aside.ts'
import { convertBodyWeight } from '@forklift/core/units'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const bench = w => [{ id: '0025', sets: [{ w, r: 5, done: true }] }]
const workout = (id, w, d, note = '') => ({ id, d, start: 1, end: 2, note, entries: bench(w) })
const ME = { id: 'u1', name: 'x' }
const OTHER = { id: 'u2', name: 'y' }
const ACCOUNT = {
  ...clone(DEF), unit: 'kg', workouts: [workout('w1', 80, '2026-10-01'), workout('w2', 82, '2026-10-02')],
  routines: [{ id: 'r1', name: 'Push', ex: [] }], bodyweight: [{ d: '2026-10-01', w: 80, t: 1000 }], week: { mon: ['r1'] }, favEx: ['0025']
}

let server
const store = () => useStore.getState()
const update = mut => store().update(mut)
async function start(account = ACCOUNT) {
  server = recordServer(api, account, { fallback: async path => (path === '/api/me' ? { user: ME } : path === '/api/config' ? { signed_in: true } : { ok: true }) })
  useStore.setState({ ready: true })
}
async function signIn(answer = true, who = ME) {
  h.ask = vi.fn(async () => answer)
  store().setUser(who, { adopt: true })
  await store().adoptProfile(h.ask)
  await store().syncNow()
}
const ids = list => (list ?? []).map(x => x.id)
const aside = (who = ME) => listSetAside(who.id).pieces
const kept = () => Object.values(saved().stashes)

beforeEach(async () => { localStorage.clear(); await reopen(); api.mockReset(); await start() })
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

// #470, case 2.
it('"Add them" converts the numbers of this device also where the account once switched only its label', async () => {
  await start({ ...clone(DEF), unit: 'kg', workouts: [workout('w1', 80, '2026-10-01')] })
  server.switchUnit('lb', false)
  update(S => { S.workouts = [workout('g1', 100, '2026-10-05')]; S.active = { id: 'run', d: '2026-10-06', start: 1, entries: bench(60) } })
  await signIn()
  const { S } = store()
  expect([S.unit, ...S.workouts.map(w => w.entries[0].sets[0].w), S.active.entries[0].sets[0].w]).toEqual(['lb', 80, 220.5, 132.5])
  expect(server.doc().workouts.map(w => w.entries[0].sets[0].w)).toEqual([80, 220.5])
})

describe('"Add them"', () => {
  it('adds what only this device has, and leaves what both have as the account has it', async () => {
    update(S => {
      S.workouts = [workout('w1', 80, '2026-10-01', 'mine'), workout('g1', 90, '2026-10-05')]
      S.routines = [{ id: 'r1', name: 'Mine', ex: [] }, { id: 'g', name: 'Pull', ex: [] }]
      S.week = { mon: ['g'], wed: ['g'] }
      S.favEx = ['0030']
      S.restSec = 45
    })
    await signIn()
    const doc = server.doc()
    expect(doc.workouts.map(w => [w.id, w.note])).toEqual([['w1', ''], ['w2', ''], ['g1', '']])
    expect(doc.routines.map(r => r.name)).toEqual(['Push', 'Pull'])
    expect([doc.week, doc.favEx]).toEqual([{ mon: ['r1'], wed: ['g'] }, ['0025', '0030']])
    // The other version of what both have is not lost.
    expect(aside().map(p => [p.key, p.data.note ?? p.data.name]).toSorted(([a], [b]) => (a < b ? -1 : 1))).toEqual([['routine:r1', 'Mine'], ['setting:week', undefined], ['workout:w1', 'mine']])
    expect(store().unsyncedChanges()).toEqual({ owed: false, count: 0 })
  })

  it('brings back what was deleted in the account', async () => {
    server.write({ ...server.doc(), workouts: ACCOUNT.workouts.slice(0, 1) })
    update(S => { S.workouts = [workout('w2', 82, '2026-10-02')] })
    await signIn()
    expect(h.ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1 }))
    expect(ids(server.doc().workouts)).toEqual(['w1', 'w2'])
  })

  it('sends only what it added', async () => {
    update(S => { S.workouts = [...clone(ACCOUNT.workouts), workout('g1', 90, '2026-10-05')] })
    await signIn()
    expect(server.sent().map(e => e.kind + ':' + e.id)).toEqual(['workout:g1'])
  })
})

describe('"Keep profile as is"', () => {
  it.each([
    ['a note', S => { S.dayNotes = { '2026-10-03': { text: 'slept badly' } } }, S => S.dayNotes],
    ['a plan', S => { S.week = { tue: ['x'] }; S.routines = [{ id: 'x', name: 'Legs', ex: [] }] }, S => S.week.tue]
  ])('keeps a copy aside also where only %s was made', async (_n, make, read) => {
    update(make)
    const made = clone(read(store().S))
    await signIn(false)
    expect(server.sent()).toEqual([])
    expect(kept().map(e => read(e.state))).toEqual([made])
    expect((await store().keptChanges())[0]).toMatchObject({ name: 'This device, before signing in' })
  })

  it.each([
    ['another version of a workout', S => { S.workouts = [workout('w1', 80, '2026-10-01', 'mine')] }],
    ['a plan for a day the account has planned', S => { S.week = { mon: ['x'] } }],
    ['favourites', S => { S.favEx = ['0030'] }]
  ])('keeps a copy aside without a question where %s is all there is', async (_n, make) => {
    update(make)
    await signIn(false)
    expect(h.ask).not.toHaveBeenCalled()
    expect(server.sent()).toEqual([])
    expect((await store().keptChanges()).map(k => k.name)).toEqual(['This device, before signing in'])
  })

  it('keeps nothing aside where the account has it all', async () => {
    update(S => { Object.assign(S, clone({ workouts: ACCOUNT.workouts, week: ACCOUNT.week, favEx: ACCOUNT.favEx }), { restSec: 45 }) })
    await signIn(false)
    expect(kept()).toEqual([])
  })

  it('sends what was set, planned and starred after the sign-in began, whatever the answer', async () => {
    update(S => { S.week = { tue: ['r1'] }; S.workouts = [workout('g1', 90, '2026-10-05')] })
    const answer = api.getMockImplementation()
    api.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
    store().setUser(ME, { adopt: true })
    await store().adoptProfile(async () => false).catch(() => {})
    update(S => { S.restSec = 45; S.favEx = ['0030']; S.week = { ...S.week, mon: ['r1', 'r1'] } })
    api.mockImplementation(answer)
    h.ask = vi.fn(async () => false)
    await store().syncNow()
    expect(h.ask).toHaveBeenCalledWith({ workouts: 1, bodyweight: 0, customEx: 0, routines: 0, setup: 1 }) // Tuesday
    const doc = server.doc()
    expect([doc.restSec, doc.favEx, doc.week]).toEqual([45, ['0025', '0030'], { mon: ['r1', 'r1'] }])
    expect(ids(doc.workouts)).toEqual(['w1', 'w2'])
  })

  it('still adds what was logged after the sign-in began, with the exercise it uses', async () => {
    update(S => { S.workouts = [workout('g1', 90, '2026-10-05')] })
    const { getMockImplementation } = api
    const answer = getMockImplementation.call(api)
    api.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
    store().setUser(ME, { adopt: true })
    await store().adoptProfile(async () => false).catch(() => {})
    update(S => {
      S.customEx = [{ id: 'c1', name: 'Sled' }]
      S.workouts.push({ ...workout('new', 1, '2026-10-06'), entries: [{ id: 'c1', sets: [{ w: 1, r: 1, done: true }] }] })
    })
    api.mockImplementation(answer)
    h.ask = vi.fn(async () => false)
    await store().syncNow()
    expect(h.ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, customEx: 0 }))
    expect([ids(server.doc().workouts), ids(server.doc().customEx)]).toEqual([['w1', 'w2', 'new'], ['c1']])
  })
})

describe('what the question counts', () => {
  const more = async (mine, account = ACCOUNT) => {
    localStorage.clear()
    await reopen({ S: { ...clone(DEF), ...clone(mine) } }) // an edit would give a weigh-in the time of now
    await start(account)
    await signIn(false)
    return h.ask.mock.calls[0]?.[0] ?? null
  }
  const none = { workouts: 0, bodyweight: 0, customEx: 0, routines: 0, setup: 0 }

  it('what only this device has, by kind', async () => {
    expect(await more({
      workouts: [workout('w1', 80, '2026-10-01'), workout('g1', 1, '2026-10-05')], customEx: [{ id: 'c1', name: 'Sled' }],
      routines: [{ id: 'g', name: 'Pull', ex: [] }], bodyweight: [{ d: '2026-10-09', w: 81, t: 5000 }],
      dayNotes: { '2026-10-03': { text: 'slept badly' } }, week: { mon: ['g'], wed: ['g'] }
    })).toEqual({ workouts: 1, bodyweight: 1, customEx: 1, routines: 1, setup: 2 })
  })
  it('a weigh-in on a day the account has one of counts where it is another one', async () => {
    const day = (w, t) => [{ d: '2026-10-01', w, t }]
    expect(await more({ bodyweight: day(80, 1000) })).toBeNull()
    expect(await more({ bodyweight: day(80, 9000) })).toBeNull()
    expect(await more({ unit: 'lb', bodyweight: day(convertBodyWeight(80, 'kg', 'lb'), 9000) })).toBeNull()
    expect(await more({ bodyweight: day(79, 500) })).toBeNull()
    // From before a day had several: another version of the account's, which stays.
    expect(await more({ bodyweight: day(81, 9000) })).toBeNull()
    const own = { id: 'g', d: '2026-10-01', at: '21:00', w: 81, t: 9000 }
    expect(await more({ bodyweight: [{ d: '2026-10-01', w: 81, t: 9000, ins: [own] }] })).toEqual({ ...none, bodyweight: 1 })
  })
  it('nothing of a note that is empty or that the account has', async () => {
    const account = { ...ACCOUNT, dayNotes: { '2026-10-03': { text: 'slept badly' } } }
    expect(await more({ dayNotes: { '2026-10-03': { text: 'slept badly' }, '2026-10-04': { _ts: 5 } } }, account)).toBeNull()
  })
  it('settings alone are no question', async () => {
    expect(await more({ restSec: 45, sound: false })).toBeNull()
  })
})

describe('a copy of the account’s own that does not say what was sent', () => {
  const back = async mine => {
    localStorage.clear()
    await reopen({ S: { ...clone(DEF), ...clone(ACCOUNT), ...mine, _ts: Date.now() + 1000 }, owner: ME.id, user: null })
    await signIn()
    return server.doc()
  }
  it('of what both have, the later by its own time stands, and what the account deleted stays deleted', async () => {
    await start({ ...ACCOUNT, workouts: [{ ...ACCOUNT.workouts[0], note: 'corrected', _ts: 5000 }] })
    const doc = await back({ workouts: [{ ...ACCOUNT.workouts[0], note: 'old', _ts: 4000 }] })
    expect(doc.workouts.map(w => w.note)).toEqual(['corrected'])
    expect(aside().map(p => p.data.note)).toEqual(['old'])
  })
  it('without a time in either, the later copy’s stands, and the account’s is kept aside', async () => {
    const doc = await back({ workouts: [{ ...ACCOUNT.workouts[0], note: 'mine' }, ACCOUNT.workouts[1]] })
    expect(doc.workouts.map(w => w.note)).toEqual(['mine', ''])
    expect(aside().map(p => [p.key, p.data.note])).toEqual([['workout:w1', '']])
  })
})

it('a workout that was kept alone brings no other change with it', async () => {
  await signIn()
  update(S => { S.active = { id: 'mine', d: '2026-10-08', start: 1, entries: bench(60) }; S.exUnit = { '0025': { unit: 'lb', _ts: 1 } } }, false)
  await store().pushState()
  await store().signOut()
  server.write({ ...server.doc(), exUnit: { '0025': { unit: 'kg', _ts: 2 } } })
  await signIn()
  expect([store().S.active.id, store().S.exUnit, aside()]).toEqual(['mine', { '0025': { unit: 'kg', _ts: 2 } }, []])
})

// ---------------------------------------------------------------- stopped in the middle

const LONG = 30_000 // starts the app anew for every save there is

/** All that is left once everything has been sent. */
function outcome() {
  const doc = server.doc()
  const said = S => ({
    unit: S.unit, workouts: (S.workouts ?? []).map(w => [w.id, w.note, w.entries[0]?.sets[0].w]), routines: ids(S.routines), week: S.week, favEx: S.favEx ?? [],
    weights: (S.bodyweight ?? []).map(b => [b.d, b.w]), notes: S.dayNotes ?? {}, restSec: S.restSec ?? DEF.restSec
  })
  return {
    server: said(doc), here: said(store().S), running: store().S.active?.id ?? null, user: store().user?.id,
    kept: kept().map(e => [e.name, said(e.state), e.state.active?.id ?? null]),
    aside: [...aside(), ...aside(OTHER)].map(p => p.key.replace(/\|\d+$/, '')).toSorted(), left: store().unsyncedChanges()
  }
}
// In place before anything reads it: happy-dom keeps the method it met first.
let onSave = null
const realSet = Reflect.get(Storage.prototype, 'setItem')
Storage.prototype.setItem = function (k, v) { if (!onSave || onSave(k)) realSet.call(this, k, v); onSave?.(k, true) }

/** Runs `act`; from its `n`th save on the app is gone, and starts again from what was saved then. `again` is what the person
    does next. False when `act` was through before that. */
async function stoppedAt(n, act, again) {
  let saves = 0
  let left = null
  const answer = api.getMockImplementation()
  onSave = (k, done) => {
    if (done && !left && k === SAVE && ++saves === n) {
      left = Object.entries(localStorage)
      api.mockImplementation(() => new Promise(() => {}))
    }
    return !left
  }
  const running = act()
  running.catch(() => {})
  await Promise.race([running, new Promise(r => { setTimeout(function look() { if (left) r(); else setTimeout(look, 5) }, 5) })])
  onSave = null
  if (!left) return false
  localStorage.clear()
  for (const [k, v] of left) localStorage.setItem(k, v)
  useStore.setState({ user: null, ready: false })
  localStorage.setItem(SAVE, left.find(([k]) => k === SAVE)[1])
  await reopen()
  api.mockImplementation(answer)
  await store().boot()
  await again()
  return true
}

const guest = S => {
  S.unit = 'lb'
  S.workouts = [workout('w1', 80, '2026-10-01', 'mine'), workout('g1', 100, '2026-10-05')]
  S.routines = [{ id: 'g', name: 'Pull', ex: [] }]
  S.week = { wed: ['g'] }
  S.dayNotes = { '2026-10-03': { text: 'slept badly' } }
  S.bodyweight = [{ d: '2026-10-01', w: 180, t: 9000 }]
  S.active = { id: 'run', d: '2026-10-06', start: 1, entries: bench(60) }
}
const offline = async run => {
  const answer = api.getMockImplementation()
  api.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
  try { await run() } finally { api.mockImplementation(answer) }
}
/** Signed in, with an edit and a running workout that the server does not know. */
const owing = async () => {
  await signIn()
  await offline(async () => {
    update(S => { S.workouts[0].note = 'edited'; S.workouts.push(workout('n1', 70, '2026-10-07')); S.active = { id: 'mine', d: '2026-10-08', start: 1, entries: bench(60) } })
    await store().pushState()
  })
}
/** The save as a copy of the account that does not say what the server has. */
const noLists = async () => {
  await owing()
  const S = clone(store().S)
  S._ts = Date.now()
  localStorage.clear()
  await reopen({ S, owner: ME.id, user: null })
}
const EMPTY = { ...clone(DEF), workouts: [] }

describe.each([
  ['"Add them"', ACCOUNT, async () => update(guest), true],
  ['"Keep profile as is"', ACCOUNT, async () => update(guest), false],
  ['a profile with nothing in it', null, async () => update(guest), true],
  ['a profile with only settings', EMPTY, async () => update(guest), true],
  ['the account back on its copy after its session ended', ACCOUNT, async () => { await owing(); store().setUser(null) }, true],
  ['the account back on a copy without lists', ACCOUNT, noLists, true],
  ['the account back after a sign-out with something unsent', ACCOUNT, async () => { await owing(); await offline(() => store().signOut({ force: true })) }, true],
  ['the same, with something logged meanwhile that is added', ACCOUNT, async () => { await owing(); await offline(() => store().signOut({ force: true })); update(guest) }, true],
  ['the same, and it is not added', ACCOUNT, async () => { await owing(); await offline(() => store().signOut({ force: true })); update(guest) }, false],
  ['the account back after a sign-out with only a workout running', ACCOUNT, async () => {
    await signIn()
    update(S => { S.active = { id: 'mine', d: '2026-10-08', start: 1, entries: bench(60) } }, false)
    await store().signOut()
  }, true]
])('signing in, stopped at any save: %s', (_n, account, before, answer) => {
  it('ends as it does without a stop', async () => {
    const act = () => signIn(answer)
    const fresh = async () => { localStorage.clear(); await reopen(); await start(account); await before() }
    await fresh()
    await act()
    const whole = outcome()
    expect(whole.left).toEqual({ owed: false, count: 0 })
    expect(whole.here).toEqual(whole.server)
    let stops = 0
    for (let n = 1; n < 60; n++) {
      await fresh()
      // Before the save that says who signed in, it is simply done again.
      const again = async () => { if (store().user) { h.ask = async () => answer; await store().syncNow() } else await act() }
      if (!(await stoppedAt(n, act, again))) break
      expect([n, outcome()]).toEqual([n, whole])
      stops++
    }
    expect(stops).toBeGreaterThan(1)
  }, LONG)
})

describe('signing out, stopped at any save', () => {
  it.each([
    ['with something unsent', owing, () => offline(() => store().signOut({ force: true }))],
    ['with nothing unsent', () => signIn(), () => store().signOut()],
    ['another account signs in over it', owing, () => offline(async () => { store().setUser(OTHER) })]
  ])('%s: signed in again, the account has all of it', async (_n, before, act) => {
    const fresh = async () => { localStorage.clear(); await reopen(); await start(); await before() }
    const back = async () => { await signIn(true); return outcome() }
    await fresh()
    await act()
    const whole = await back()
    let stops = 0
    for (let n = 1; n < 60; n++) {
      await fresh()
      if (!(await stoppedAt(n, act, async () => {}))) break
      expect([n, await back()]).toEqual([n, whole])
      stops++
    }
    expect(stops).toBeGreaterThan(0)
  }, LONG)
})
