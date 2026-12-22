// @vitest-environment happy-dom

/* A sign-in whose adoption could not read the server (a 502, a dropped connection) holds sync. A
   sign-out in that state counted nothing as owed and wiped the guest's workouts and whatever was
   logged during the hold, with nothing stashed. (QA 2026-10-06, also in v1.3.9.) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => true }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { recordServer } from './record-server.test-helper.js'
import { saved } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const w = (id, d = '2026-09-01') => ({ id, d, start: 1, end: 2, entries: [] })
const ids = xs => (xs || []).map(x => x.id).sort()
const badGateway = () => Object.assign(new Error('HTTP 502'), { status: 502 })

beforeEach(() => { localStorage.clear(); api.mockReset(); useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true }) })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('signing out while a sign-in is held', () => {
  it('asks first, keeps the guest\'s and the held copy\'s workouts, and adds them back on the next sign-in', async () => {
    useStore.getState().update(s => { s.workouts = [w('g1'), w('g2', '2026-09-02')] })
    const U = { id: 'u1', name: 'Olga' }
    useStore.getState().setUser(U, { adopt: true })
    api.mockRejectedValueOnce(badGateway())
    await expect(useStore.getState().adoptProfile(async () => true)).rejects.toThrow()
    useStore.getState().update(s => { s.workouts.push(w('h1', '2026-09-03')) })   // trains during the hold

    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    api.mockResolvedValue({ ok: true })
    const asked = await useStore.getState().signOut()
    expect(asked.owed).toBe(true)
    expect(ids(useStore.getState().S.workouts)).toEqual(['g1', 'g2', 'h1'])   // nothing wiped yet
    const forced = await useStore.getState().signOut({ force: true })
    expect(forced.stashed).toBe(true)
    const stash = Object.values(saved().stashes)[0]
    expect(ids(stash.state.workouts)).toEqual(['g1', 'g2', 'h1'])

    // back as the same account: the server's profile, with the kept workouts added to it
    api.mockReset()
    const server = recordServer(api, { ...clone(DEF), restSec: 70, workouts: [w('w1', '2026-08-01')] })
    useStore.getState().setUser(U, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    const S = useStore.getState().S
    expect(ids(S.workouts)).toEqual(['g1', 'g2', 'h1', 'w1'])
    expect(S.restSec).toBe(70)   // the account's settings
    await useStore.getState().pushState()
    expect(ids(server.doc().workouts)).toEqual(['g1', 'g2', 'h1', 'w1'])
  })
})
