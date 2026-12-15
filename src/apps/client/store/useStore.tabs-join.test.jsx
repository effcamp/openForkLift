// @vitest-environment happy-dom

/* Two tabs of one browser share the saved copy. Each used to write its whole in-memory copy over
   it, so a change one tab saved and had not pushed (offline, the server down, a guest) was lost
   the moment the other tab saved anything; a second tab's pull wrote `active: null` over the
   workout running in the first; and a sign-out in one tab decided from its own stale copy and
   wiped what the other tab owed. (QA 2026-10-06, also in v1.3.9.) Each "tab" is a fresh import of
   the store sharing one localStorage, as in the other tab tests. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordServer } from './record-server.test-helper.js'

const h = vi.hoisted(() => ({ api: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => h.api(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: () => {} }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {}, stopRest: () => {}, abandonWork: () => {} }) } }))

// The store's heavy imports (the 1 MB exercise table, the sync and mobile libraries) are
// transformed here, while the file is collected. Cold, that took seconds and was billed to the
// first test, past its timeout under a parallel run. The store itself is not imported here, so
// no extra tab listens on the window; vi.resetModules() in openTab keeps the transforms.
await Promise.all([
  import('@forklift/core/exercises'), import('../lib/mobile.ts'), import('@forklift/core/sync-merge'), import('../lib/media-store.ts'),
  import('../lib/remote.ts'), import('../lib/health-sync.ts'), import('@forklift/core/i18n'),
])

const clone = v => JSON.parse(JSON.stringify(v))
const w = (id, d = '2026-09-01') => ({ id, d, start: 1, end: 2, entries: [] })
const ids = st => (st?.workouts || []).map(x => x.id).sort()
const httpError = (status, data) => Object.assign(new Error(data?.error || 'HTTP ' + status), { status, data })
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms))
const saved = () => JSON.parse(localStorage.getItem('gym_state_v1'))

let tabs = []
let DEF
// Tabs of earlier tests still listen on the same window; each test is another account, so they
// take no part (a tab joins only copies of the account it last saw).
let OWNER = 'u0'
async function openTab(user = { id: OWNER }) {
  vi.resetModules()
  const m = await import('./useStore.ts')
  DEF = m.DEF
  tabs.push(m.useStore)
  m.useStore.setState({ user, ready: true })
  return m.useStore
}
// The browser telling the other tabs that this one saved (it never tells the tab that wrote).
const announce = () => window.dispatchEvent(new StorageEvent('storage', { key: 'gym_state_wid', newValue: localStorage.getItem('gym_state_wid') }))

// The server (record-server.test-helper.js): `doc` is the profile its records make, and setting it
// is another device writing that profile.
let current = null
function server(doc) {
  const fn = vi.fn()
  h.api = (...a) => fn(...a)
  const r = recordServer(fn, doc)
  r.route(p => p.startsWith('/api/logout'), () => ({ ok: true }))
  current = r
  return {
    r,
    get doc() { return r.doc() },
    set doc(v) { r.write(v) },
    get offline() { return !!r.failing },
    set offline(v) { r.failing = v ? new TypeError('Failed to fetch') : null },
  }
}
// This browser's copy, in step with the server for the account.
const savedCopy = doc => {
  const S = { ...clone(DEF), ...clone(doc), _ts: 100 }
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  current.markInStep(OWNER)
}

beforeEach(async () => {
  localStorage.clear()
  OWNER = 'u' + (Number(OWNER.slice(1)) + 1)
  localStorage.setItem('gym_owner', OWNER)
  tabs = []
  DEF = (await import('./useStore.ts')).DEF
})
afterEach(() => { for (const t of tabs) t.setState({ user: null, ready: false }); localStorage.clear() })

describe('two tabs of one browser keep each other\'s changes', () => {
  it('offline: a workout finished in a tab that is then closed survives the other tab\'s next change, and reaches the server', async () => {
    const srv = server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    savedCopy(srv.doc, 1)
    const A = await openTab()
    const B = await openTab()
    srv.offline = true
    B.getState().update(s => { s.workouts.push(w('w2', '2026-09-02')); s.bodyweight = [{ d: '2026-09-02', w: 77.7, t: Date.now() }] })
    await B.getState().pushState()                 // fails: offline
    B.setState({ user: null, ready: false })        // the tab is closed (no event reaches A in time)
    A.getState().update(s => { s.restSec = 45 })
    expect(ids(saved())).toEqual(['w1', 'w2'])
    expect(saved().bodyweight.map(e => e.w)).toEqual([77.7])
    expect(saved().restSec).toBe(45)
    srv.offline = false
    await A.getState().pushState()
    expect(ids(srv.doc)).toEqual(['w1', 'w2'])
    expect(srv.doc.bodyweight.map(e => e.w)).toEqual([77.7])
  })

  it('guests: what one tab logged survives the other tab\'s setting change', async () => {
    localStorage.removeItem('gym_owner')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...clone(DEF), _ts: 100, workouts: [w('g1')] }))
    const A = await openTab(null)
    const B = await openTab(null)
    A.getState().update(s => { s.workouts.push(w('g2', '2026-09-03')) })
    B.getState().update(s => { s.restSec = 120 })
    expect(ids(saved())).toEqual(['g1', 'g2'])
    expect(saved().restSec).toBe(120)
  })

  it('a second tab\'s pull keeps the workout running in the first', async () => {
    const srv = server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    savedCopy(srv.doc, 1)
    const A = await openTab()
    const B = await openTab()
    A.getState().update(s => { s.active = { id: 'run1', start: Date.now(), entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }] }] } })
    // another device writes; B (no change of its own) pulls and adopts the server's copy
    srv.doc = { ...clone(srv.doc), workouts: [w('w1'), w('wX', '2026-09-04')], _rev: 2, _ts: 300 }
    await B.getState().pullState()
    expect(saved().active?.id).toBe('run1')
    expect(saved().active.entries[0].sets).toHaveLength(2)
    expect(ids(saved())).toEqual(['w1', 'wX'])
  })

  it('the other tab takes a saved change into memory as soon as the browser says so', async () => {
    const srv = server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    savedCopy(srv.doc, 1)
    const A = await openTab()
    const B = await openTab()
    B.getState().update(s => { s.workouts.push(w('w2', '2026-09-02')) }, false)
    announce()
    expect(ids(A.getState().S)).toEqual(['w1', 'w2'])
  })

  it('sign-out in one tab counts, and keeps, what the other tab finished offline', async () => {
    const srv = server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    savedCopy(srv.doc, 1)
    const A = await openTab()
    const B = await openTab()
    srv.offline = true
    B.getState().update(s => { s.workouts.push(w('w2', '2026-09-02')) })
    await B.getState().pushState()
    srv.offline = false   // only tab B's push failed; A is online when it signs out
    const r = await A.getState().signOut()
    // A's last push carried B's workout before the wipe (or, had it failed, the sign-out would say it is owed)
    expect(r.owed).toBe(false)
    expect(ids(srv.doc)).toEqual(['w1', 'w2'])
  })
  // QA retest 2026-10-06: the tab that signed in (or signed up) still compared against the owner it
  // had loaded with, so it took no part in the join until it had saved once itself, and that save
  // wrote its copy over a weigh-in and a running workout another tab had logged.
  it('a tab that just signed in sees the other tab\'s saves and keeps them, running workout included', async () => {
    localStorage.removeItem('gym_owner')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...clone(DEF), _ts: 100, workouts: [w('g1')] }))
    const srv = server(null)
    const A = await openTab(null)
    A.getState().setUser({ id: OWNER, name: 'Tess' })   // signs up here; nothing saved since
    const B = await openTab()                              // opened afterwards, on the account
    srv.offline = true
    B.getState().update(s => {
      s.bodyweight = [{ d: '2026-09-05', w: 66.6, t: Date.now() }]
      s.active = { id: 'run2', start: Date.now(), entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }] }] }
    })
    announce()
    expect(A.getState().S.bodyweight.map(e => e.w)).toEqual([66.6])
    expect(A.getState().S.active?.id).toBe('run2')
    A.getState().update(s => { s.restSec = 135 })
    expect(saved().bodyweight.map(e => e.w)).toEqual([66.6])
    expect(saved().active?.id).toBe('run2')
    expect(saved().restSec).toBe(135)
  })

  it('a tab that just signed in joins a closed tab\'s save on its next change', async () => {
    localStorage.removeItem('gym_owner')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...clone(DEF), _ts: 100, workouts: [w('g1')] }))
    const srv = server(null)
    const A = await openTab(null)
    A.getState().setUser({ id: OWNER, name: 'Tess' })
    const B = await openTab()
    srv.offline = true
    B.getState().update(s => { s.workouts.push(w('w2', '2026-09-02')); s.bodyweight = [{ d: '2026-09-05', w: 66.6, t: Date.now() }] })
    B.setState({ user: null, ready: false })   // closed before the browser told A
    A.getState().update(s => { s.restSec = 135 })
    expect(ids(saved())).toEqual(['g1', 'w2'])
    expect(saved().bodyweight.map(e => e.w)).toEqual([66.6])
  })

  it('a tab that signed out joins what another signed-out tab saves next', async () => {
    const srv = server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    savedCopy(srv.doc, 1)
    const A = await openTab()
    await A.getState().signOut()
    const B = await openTab(null)   // a guest tab opened after the sign-out
    B.getState().update(s => { s.workouts.push(w('g9', '2026-09-09')) })
    A.getState().update(s => { s.restSec = 50 })
    expect(ids(saved())).toEqual(['g9'])
    expect(saved().restSec).toBe(50)
  })
  it('a sign-in asks about what another guest tab saved too, and then joins only the account\'s saves', async () => {
    localStorage.removeItem('gym_owner')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...clone(DEF), _ts: 100, workouts: [w('g1')] }))
    server(null)
    const A = await openTab(null)
    const B = await openTab(null)
    B.getState().update(s => { s.workouts.push(w('g2', '2026-09-02')) })   // A not told yet
    A.getState().setUser({ id: OWNER, name: 'Tess' }, { adopt: true })
    expect(JSON.parse(localStorage.getItem('gym_adopt')).pre.workouts.sort()).toEqual(['g1', 'g2'])
  })
})
