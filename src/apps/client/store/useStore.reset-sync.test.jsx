// @vitest-environment happy-dom

/* QA, v1.3.9 (t8): "Reset everything" on one device was undone by the next device that pushed a
   change of its own. With records, the reset deletes on the server every record it held, this
   device's and those it never pulled, and a deletion stays deleted: another device's older edit
   loses to it, while what that device logs after it (a new record) is kept, whatever its clock
   says. A backup restored after the reset writes its records again, and they stay. */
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
const ids = xs => (xs || []).map(x => x.id)
const workout = (id, end) => ({ id, d: '2026-09-20', start: end - 1000, end, entries: [] })
let uid = 'u0'
const signedIn = S => useStore.setState({ S, user: { id: uid }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
// The server holds `S` and this device agrees with it.
const inStep = async S => { const srv = recordServer(api, S); srv.markInStep(uid); await reopen(); signedIn(clone(S)); return srv }
const PROFILE = { ...clone(DEF), workouts: [workout('w1', 50), workout('w2', 60)], routines: [{ id: 'r1', name: 'A', ex: [], _ts: 10 }], bodyweight: [{ d: '2026-09-01', w: 80, t: 10 }] }
const empty = S => {
  expect(S.workouts).toEqual([])
  expect(S.routines).toEqual([])
  expect(S.bodyweight).toEqual([])
}

beforeEach(async () => { uid = 'u-' + Math.random().toString(36).slice(2); localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('Reset everything', () => {
  it('empties the server, what this copy held and what it never pulled', async () => {
    const srv = await inStep(PROFILE)
    srv.write({ ...srv.doc(), workouts: [...PROFILE.workouts, workout('w-elsewhere', 70)] }, Date.now() - 1000)   // another device's
    useStore.getState().resetEverything()
    await useStore.getState().pushState()
    empty(srv.doc())
    empty(useStore.getState().S)
  })

  it('a device that has not seen it and pushes a change from before keeps the reset, not the old profile', async () => {
    const srv = await inStep(PROFILE)
    useStore.getState().update(s => { s.workouts[0].note = 'from before'; s.restSec = 45 })   // unsent
    srv.write({ ...clone(DEF) }, Date.now() + 1000)   // the reset, on another device
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    empty(srv.doc())
    empty(useStore.getState().S)
  })

  it('what that device logged after the reset is kept, whatever its clock says', async () => {
    const srv = await inStep(PROFILE)
    srv.write({ ...clone(DEF) }, Date.now() + 3600e3)   // this device's clock is an hour behind the resetting one
    useStore.getState().update(s => { s.workouts.push(workout('after', Date.now())) })
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    expect(ids(srv.doc().workouts)).toEqual(['after'])
    expect(ids(useStore.getState().S.workouts)).toEqual(['after'])
  })
})

describe('a backup restored after a reset', () => {
  it('writes its records again', async () => {
    const srv = await inStep(PROFILE)
    srv.write({ ...clone(DEF) }, Date.now() - 1000)   // the reset
    await useStore.getState().pullState()
    useStore.getState().importBackup({ ...clone(PROFILE), _ts: 50 })   // an old backup
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2'])
    expect(ids(srv.doc().routines)).toEqual(['r1'])
  })

  it('a device that saw the reset keeps the restored backup when its own change goes up', async () => {
    const srv = await inStep(PROFILE)
    srv.write({ ...clone(DEF) }, Date.now() - 2000)   // the reset
    await useStore.getState().pullState()
    useStore.getState().update(s => { s.workouts.push(workout('gym-today', Date.now())) })
    srv.write({ ...clone(PROFILE) }, Date.now() - 1000)   // the restore, on the other device
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    expect(ids(srv.doc().workouts).sort()).toEqual(['gym-today', 'w1', 'w2'])
    expect(ids(useStore.getState().S.workouts).sort()).toEqual(['gym-today', 'w1', 'w2'])
  })
})
