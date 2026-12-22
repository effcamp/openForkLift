// @vitest-environment happy-dom

/* QA, v1.3.9: importing a backup replaced the server copy outright, and a workout another device
   had synced meanwhile was gone. The import stays a deliberate replace, but the server is asked
   first: what it holds that the backup does not is said in the confirm, with the choice to merge
   it in (views/Settings.tsx doImport). */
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
const workout = (id, d = '2026-09-20') => ({ id, d, start: 1, end: 2, entries: [] })
let uid = 'u0'
const signedIn = S => useStore.setState({ S, user: { id: uid }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
const BACKUP = { ...clone(DEF), _ts: 50, restSec: 120, workouts: [workout('w1'), workout('w2')] }
const SERVER = { ...clone(DEF), restSec: 60, workouts: [workout('w1'), workout('w2'), workout('elsewhere', '2026-09-26')] }
// This device in step with a server that held `here`; the server has moved on to SERVER since.
const movedOn = async (here = { ...clone(DEF), workouts: [workout('w1')] }) => {
  const srv = recordServer(api, here)
  srv.markInStep(uid)
  await reopen()
  signedIn(clone(here))
  srv.write(clone(SERVER))
  return srv
}

beforeEach(async () => { uid = 'u-' + Math.random().toString(36).slice(2); localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('importing a backup over a profile that moved on', () => {
  it('names the workouts on the server that the backup lacks', async () => {
    await movedOn()
    expect(await useStore.getState().importConflict(BACKUP)).toMatchObject({ workouts: 1 })
  })

  it('nothing to say when the backup has everything, when signed out, or when the server cannot be asked', async () => {
    const srv = recordServer(api, clone(BACKUP))
    srv.markInStep(uid)
    await reopen()
    signedIn(clone(DEF))
    expect(await useStore.getState().importConflict(BACKUP)).toBeNull()
    srv.failing = new TypeError('Failed to fetch')
    expect(await useStore.getState().importConflict(BACKUP)).toBeNull()
    srv.failing = null
    useStore.setState({ user: null })
    expect(await useStore.getState().importConflict({ ...BACKUP, workouts: [] })).toBeNull()
  })

  it('"Merge them in" keeps the backup\'s settings and every workout of both', async () => {
    const srv = await movedOn()
    const c = await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP, { mergeWith: c })
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2', 'elsewhere'])
    expect(srv.doc().restSec).toBe(120)
  })

  // Review of 771184c9: a workout logged here and not yet sent was neither counted nor merged.
  it('counts this device\'s unsent workouts too, and "Merge them in" keeps them', async () => {
    const srv = await movedOn()
    useStore.getState().update(s => { s.workouts.push(workout('unsent', '2026-09-27')) })
    const c = await useStore.getState().importConflict(BACKUP)
    expect(c).toMatchObject({ workouts: 2, local: true })   // 'elsewhere' on the server, 'unsent' here
    useStore.getState().importBackup(BACKUP, { mergeWith: c })
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts).sort()).toEqual(['elsewhere', 'unsent', 'w1', 'w2'])
  })

  it('"Replace anyway" replaces what the check read, and keeps what another device wrote since', async () => {
    const srv = await movedOn()
    await useStore.getState().importConflict(BACKUP)
    srv.write({ ...srv.doc(), workouts: [...srv.doc().workouts, workout('meanwhile', '2026-09-28')] })
    useStore.getState().importBackup(BACKUP)
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2', 'meanwhile'])
    expect(srv.doc().restSec).toBe(120)
  })

  it('with no check before it (the server could not be asked), it replaces what this copy knew of', async () => {
    const srv = await movedOn()
    useStore.getState().importBackup({ ...BACKUP, workouts: [workout('w2')] })
    await useStore.getState().pushState()
    // w1 was this copy's and goes; what it never pulled stays
    expect(ids(srv.doc().workouts).sort()).toEqual(['elsewhere', 'w2'])
  })
})

// RC review 2026-10-07: a backup imported mid-workout dropped the workout running on this device.
// "Merge them in" set the backup's `active` (none) over it, and the replace took the backup's
// whole copy, `active` included. A running session lives on this device only, so no backup or
// server copy can stand in for it: it stays, in the unit of the copy that replaces this one.
describe('a backup imported while a workout is running', () => {
  const running = { start: 1000, entries: [{ id: 'bench', sets: [{ w: 100, r: 5, done: true }] }] }
  it('"Merge them in" keeps the running workout', async () => {
    await movedOn()
    useStore.setState({ S: { ...useStore.getState().S, active: clone(running) } })
    const c = await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP, { mergeWith: c })
    expect(useStore.getState().S.active).toEqual(running)
  })
  it('"Replace anyway" and the plain import keep it too', async () => {
    await movedOn()
    useStore.setState({ S: { ...useStore.getState().S, active: clone(running) } })
    await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP)
    expect(useStore.getState().S.active).toEqual(running)
    useStore.setState({ user: null })
    useStore.getState().importBackup({ ...BACKUP, active: null })
    expect(useStore.getState().S.active).toEqual(running)
  })
  it('in the backup\'s unit when the backup is in another one', async () => {
    signedIn({ ...clone(DEF), _ts: 200, unit: 'kg', workouts: [workout('w1')], active: clone(running) })
    useStore.setState({ user: null })
    useStore.getState().importBackup({ ...BACKUP, unit: 'lb' })
    const S = useStore.getState().S
    expect(S.unit).toBe('lb')
    expect(S.active.start).toBe(1000)
    expect(S.active.entries[0].sets[0].w).not.toBe(100)
  })
  it('a backup taken mid-workout still brings its session when none runs here', async () => {
    signedIn({ ...clone(DEF), _ts: 200, workouts: [workout('w1')] })
    useStore.setState({ user: null })
    useStore.getState().importBackup({ ...BACKUP, active: clone(running) })
    expect(useStore.getState().S.active).toEqual(running)
  })
})

// Data safety (owner, 10-14): without an account this copy is the only one. A workout logged
// since the backup was made is asked about, and "Merge them in" keeps it; nothing is sent anywhere.
describe('importing a backup with no account (local mode, a guest)', () => {
  const local = () => useStore.setState({ S: { ...clone(DEF), _ts: 200, workouts: [workout('w1'), workout('since', '2026-09-28')] }, user: null, ready: true })

  it('names the workouts on this device that the backup lacks, without asking a server', async () => {
    local()
    const c = await useStore.getState().importConflict(BACKUP)
    expect(c).toMatchObject({ workouts: 1, device: true })
    expect(api).not.toHaveBeenCalled()
  })

  it('"Merge them in" keeps the backup\'s settings and every workout of both', async () => {
    local()
    const c = await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP, { mergeWith: c })
    const S = useStore.getState().S
    expect(ids(S.workouts).sort()).toEqual(['since', 'w1', 'w2'])
    expect(S.restSec).toBe(120)
    expect(api).not.toHaveBeenCalled()
  })

  it('"Replace anyway" still replaces', async () => {
    local()
    await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
  })
})
