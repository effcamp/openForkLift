// @vitest-environment happy-dom

/* QA, v1.3.9: importing a backup replaced the server copy outright, and a workout another device
   had synced meanwhile was gone. The import stays a deliberate replace, but the server is asked
   first: what it holds that the backup does not is said in the confirm, with the choice to add the
   backup to it instead (components/backup-restore.ts). */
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
    expect(await useStore.getState().importConflict(BACKUP)).toMatchObject({ workouts: 1, account: true, heard: true })
  })

  it('names none when the backup has everything, and says when the server could not be asked', async () => {
    const srv = recordServer(api, clone(BACKUP))
    srv.markInStep(uid)
    await reopen()
    signedIn(clone(DEF))
    expect(await useStore.getState().importConflict(BACKUP)).toMatchObject({ workouts: 0, heard: true })
    srv.failing = new TypeError('Failed to fetch')
    expect(await useStore.getState().importConflict(BACKUP)).toMatchObject({ workouts: 0, account: true, heard: false })
    srv.failing = null
    useStore.setState({ user: null })
    expect(await useStore.getState().importConflict({ ...BACKUP, workouts: [] })).toMatchObject({ workouts: 0, account: false, heard: false })
  })

  // A server that does not answer held the question up for as long as the request did.
  it('asks after ten seconds without the server, and what comes in later stays', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const srv = await movedOn()
      const answer = api.getMockImplementation()
      let go
      api.mockImplementationOnce(async (...a) => { await new Promise(r => { go = r }); return answer(...a) })
      const asking = useStore.getState().importConflict({ ...BACKUP, workouts: [workout('w2')] })
      await vi.advanceTimersByTimeAsync(10_000)
      const asked = await asking
      expect(asked).toMatchObject({ workouts: 1, heard: false })
      go()
      await vi.advanceTimersByTimeAsync(10)
      expect(ids(useStore.getState().S.workouts)).toContain('elsewhere')
      useStore.getState().importBackup({ ...BACKUP, workouts: [workout('w2')] }, { asked })
      await useStore.getState().pushState()
      expect(ids(srv.doc().workouts).sort()).toEqual(['elsewhere', 'w2'])
    } finally { vi.useRealTimers() }
  })

  it('"Merge them in" adds what only the backup has, and leaves the settings and the rest alone', async () => {
    const srv = await movedOn()
    const c = await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP, { merge: true, asked: c })
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2', 'elsewhere'])
    expect(srv.doc().restSec).toBe(60)
  })

  // Review of 771184c9: a workout logged here and not yet sent was neither counted nor merged.
  it('counts this device\'s unsent workouts too, and "Merge them in" keeps them', async () => {
    const srv = await movedOn()
    useStore.getState().update(s => { s.workouts.push(workout('unsent', '2026-09-27')) })
    const c = await useStore.getState().importConflict(BACKUP)
    expect(c).toMatchObject({ workouts: 2, account: true, heard: true })   // 'elsewhere' on the server, 'unsent' here
    useStore.getState().importBackup(BACKUP, { merge: true, asked: c })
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
    useStore.getState().importBackup(BACKUP, { merge: true, asked: c })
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
  it('in its own unit, also when the backup is in another one: that is converted', async () => {
    signedIn({ ...clone(DEF), _ts: 200, unit: 'kg', workouts: [workout('w1')], active: clone(running) })
    useStore.setState({ user: null })
    const lifted = { ...workout('w1'), entries: [{ id: 'bench', sets: [{ w: 220.5, r: 5, done: true }] }] }
    useStore.getState().importBackup({ ...BACKUP, unit: 'lb', workouts: [lifted] })
    const S = useStore.getState().S
    expect(S.unit).toBe('kg')
    expect(S.active).toEqual(running)
    expect(S.workouts[0].entries[0].sets[0].w).toBe(100)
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
    expect(c).toMatchObject({ workouts: 1, account: false })
    expect(api).not.toHaveBeenCalled()
  })

  it('"Merge them in" keeps every workout of both, and what was set here', async () => {
    local()
    useStore.getState().update(s => { s.restSec = 75; s.timerFlash = false })
    const c = await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup({ ...BACKUP, timerFlash: true }, { merge: true, asked: c })
    const S = useStore.getState().S
    expect(ids(S.workouts).sort()).toEqual(['since', 'w1', 'w2'])
    expect(S.restSec).toBe(75)
    expect(S.timerFlash).toBe(true) // never chosen here
    expect(api).not.toHaveBeenCalled()
  })

  it('"Replace anyway" still replaces', async () => {
    local()
    await useStore.getState().importConflict(BACKUP)
    useStore.getState().importBackup(BACKUP)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
  })
})
