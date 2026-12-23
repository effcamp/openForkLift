// @vitest-environment happy-dom

/* A workout kept aside by a sign-out comes back on the next sign-in in the unit of the profile it
   joins: switched to lb (converting) on another device meanwhile, its 100 kg sets came back as
   100 lb, and finishing it logged the wrong weights. (QA 2026-10-06.) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { convertStateUnit } from '@forklift/core/units'
import { recordServer } from './record-server.test-helper.js'
import { reopen, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const active = { id: 'run1', d: '2026-10-06', start: 1, name: 'Push', entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: false }] }] }
beforeEach(async () => { localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('a kept running workout and a unit switch elsewhere', () => {
  it('comes back converted into the profile\'s unit', async () => {
    const S = { ...clone(DEF), _ts: 100, unit: 'kg', workouts: [], active: clone(active) }
    const server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [] })
    server.markInStep('u1')
    await reopen()
    useStore.setState({ S, user: { id: 'u1', name: 'x' }, ready: true })
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    // meanwhile, another device switches the profile to lb, converting
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at: 400, convert: true } })
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    const after = useStore.getState().S
    expect(after.unit).toBe('lb')
    expect(after.active.entries[0].sets[0].w).toBeCloseTo(220.5, 0)
  })

  const bench = w => [{ id: '0025', sets: [{ w, r: 5, done: true }] }]
  const lifts = S => [S.unit, S.active?.entries[0].sets[0].w, S.workouts[0].entries[0].sets[0].w]
  const history = w => [{ id: 'w1', d: '2026-10-01', start: 1, end: 2, entries: bench(w) }]
  async function signedInAt(server, change) {
    server.markInStep('u1')
    await reopen({ user: { id: 'u1', name: 'x' } })
    useStore.setState({ ready: true })
    useStore.getState().update(change)
  }
  const signInAgain = async () => {
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    useStore.setState({ ready: true })
    await useStore.getState().adoptProfile(async () => true)
    for (let i = 0; i < 3; i++) await useStore.getState().pushState()
  }

  // Found by the simulator (run 209180).
  it('keeps its numbers where only the label was switched, also on a server put back to before that', async () => {
    const server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: history(80) })
    const backup = server.backup()
    server.switchUnit('lb', false)
    await signedInAt(server, S => { S.active = { ...clone(active), entries: bench(60) } })
    await useStore.getState().pushState()
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    server.putBack(backup)
    await signInAgain()
    expect(lifts(useStore.getState().S)).toEqual(['kg', 60, 80])
    server.switchUnit('lb', false) // another device tells it of the switch again
    await useStore.getState().pullState()
    expect(lifts(useStore.getState().S)).toEqual(['lb', 60, 80])
  })

  it('the same in a copy that is kept a second time, joined with the first', async () => {
    const server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: history(80) })
    const [S, sync] = [{ ...server.doc(), active: { ...clone(active), entries: bench(60) }, restSec: 77 }, server.inStep('u1')]
    sync.pending = { 'setting:restSec': { at: Date.now() - 60_000 } }
    server.switchUnit('lb', false)
    const kept = { server: location.origin, uid: 'u1', name: 'x', at: 1, state: S, sync }
    server.markInStep('u1')
    await reopen({ user: { id: 'u1', name: 'x' }, stashes: { [location.origin + '|u1']: kept } })
    useStore.setState({ ready: true })
    useStore.getState().update(s => { s.restSec = 78 })
    const answer = api.getMockImplementation()
    api.mockImplementation(async () => { throw new TypeError('no connection') })
    await useStore.getState().signOut({ force: true })
    const both = await useStore.getState().keptState(location.origin, 'u1')
    expect(lifts(both)).toEqual(['lb', 60, 80])
    expect(both.unitSet).toEqual(server.doc().unitSet)
    api.mockImplementation(answer)
    await signInAgain()
    expect(lifts(useStore.getState().S)).toEqual(['lb', 60, 80])
    expect(server.doc().restSec).toBe(78)
  })
})
