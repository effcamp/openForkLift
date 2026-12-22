// @vitest-environment happy-dom

/* Signing in with "Add them" merges a guest's (or a local-mode phone's) copy into the account.
   What that copy recorded about itself must not be applied to the account: its removals are
   keyed by day (weigh-ins) and exercise (favourites), and named the account's own entries; its
   "Reset everything" stamp made every other device of the account drop its unsent settings and
   plan as if the account had been reset. (QA 2026-10-06.) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const up = f => useStore.getState().update(f)

beforeEach(async () => { localStorage.clear(); await reopen(); api.mockReset(); useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true }) })
afterEach(() => { localStorage.clear() })

describe('sign-in "Add them" keeps the account\'s own entries and history', () => {
  it('a guest\'s removed weigh-in and unstarred favourite do not delete the account\'s', async () => {
    const t0 = Date.now() - 30 * 86400e3
    up(s => { s.bodyweight = [{ d: '2026-09-01', w: 8.2, t: Date.now() }] })
    up(s => { s.bodyweight = [] })
    up(s => { s.favEx = ['0025'] })
    up(s => { s.favEx = [] })
    up(s => { s.workouts = [{ id: 'gw1', d: '2026-10-05', start: Date.now() - 3600e3, end: Date.now(), entries: [] }] })
    const server = { ...clone(DEF), _ts: t0, workouts: [], favEx: ['0025', '0047'],
      bodyweight: [{ d: '2026-08-31', w: 82, t: t0 }, { d: '2026-09-01', w: 81.8, t: t0 }, { d: '2026-09-02', w: 81.5, t: t0 }], _rev: 7 }
    const srv = recordServer(api, server)
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    const S = useStore.getState().S
    expect(S.bodyweight.map(b => b.d)).toEqual(['2026-08-31', '2026-09-01', '2026-09-02'])
    expect(S.favEx).toContain('0025')
    await useStore.getState().pushState()
    expect(srv.doc().bodyweight.map(b => b.d)).toEqual(['2026-08-31', '2026-09-01', '2026-09-02'])
    expect(srv.doc().favEx).toContain('0025')
    expect(S.workouts.map(w => w.id)).toContain('gw1')
  })

  it('a guest\'s "Reset everything" does not become the account\'s reset', async () => {
    const t0 = Date.now() - 10 * 86400e3
    up(s => { s.favEx = ['0025']; s.exNotes = { '0025': 'test' }; s.workouts = [{ id: 'gw0', d: '2026-09-30', start: 1, entries: [] }] })
    await useStore.getState().resetEverything()
    up(s => { s.workouts = [{ id: 'gw1', d: '2026-10-05', start: Date.now() - 3600e3, end: Date.now(), entries: [] }] })
    const server = { ...clone(DEF), _ts: t0, workouts: [{ id: 'sw1', d: '2026-09-20', start: t0, end: t0 + 1, entries: [] }],
      favEx: ['0025'], exNotes: { '0025': 'seat 4, pin 7' }, week: { 1: 'r1' }, routines: [{ id: 'r1', name: 'A', ex: [], _ts: t0 }], _rev: 7 }
    const srv = recordServer(api, server)
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    await useStore.getState().pushState()
    const doc = srv.doc()
    expect(doc.resetAt).toBeUndefined()
    expect(doc.resetIds).toBeUndefined()
    // the account keeps its own history, plan, notes and favourites
    expect(doc.workouts.map(w => w.id).sort()).toEqual(['gw1', 'sw1'])
    expect(doc.week).toEqual({ 1: 'r1' })
    expect(doc.exNotes['0025']).toBe('seat 4, pin 7')
    expect(doc.favEx).toContain('0025')
  })
})

describe('sign-in asks about a plan built while signed out, and keeps what it drops', () => {
  const server = () => ({ ...clone(DEF), _ts: Date.now() - 1e6, routines: [{ id: 'sr1', name: 'Push Day', ex: [] }], week: { 1: 'sr1' }, workouts: [{ id: 'sw1', d: '2026-09-01', start: 1, entries: [] }], _rev: 7 })
  const guestPlan = () => {
    up(s => {
      s.routines = [{ id: 'g1', name: 'LOCAL A', ex: [] }, { id: 'g2', name: 'LOCAL B', ex: [] }]
      s.week = { 1: 'g1', 4: 'g2' }
      s.exNotes = { '0025': 'elbows in' }
      s.gymCards = [{ id: 'card1', label: 'FitX', value: '123', fmt: 'qrcode' }]
      s.restSec = 75
    })
  }
  it('a guest with only a plan is asked; "Add them" keeps the routines, the free plan days, notes and cards', async () => {
    guestPlan()
    recordServer(api, server())
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    const ask = vi.fn(async () => true)
    await useStore.getState().adoptProfile(ask)
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ routines: 2, setup: 3 }))
    const S = useStore.getState().S
    expect(S.routines.map(r => r.id).sort()).toEqual(['g1', 'g2', 'sr1'])
    expect(S.week).toEqual({ 1: 'sr1', 4: 'g2' })   // the account's Monday, the device's Thursday
    expect(S.exNotes['0025']).toBe('elbows in')
    expect(S.gymCards.map(c => c.id)).toEqual(['card1'])
  })
  it('"Keep profile as is" keeps the device\'s copy aside, to save as a backup file', async () => {
    guestPlan()
    recordServer(api, server())
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    expect(useStore.getState().S.routines.map(r => r.id)).toEqual(['sr1'])
    const kept = await useStore.getState().keptChanges()
    expect(kept).toHaveLength(1)
    const state = await useStore.getState().keptState(kept[0].server, kept[0].uid)
    expect(state.routines.map(r => r.id)).toEqual(['g1', 'g2'])
    expect(state.restSec).toBe(75)
  })
})
