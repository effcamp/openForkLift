// @vitest-environment happy-dom

/* Restoring a backup is how a mistake is undone, so what the backup holds must come back and stay,
   though it was deleted since (QA 2026-10-06), and another device's older unsent change must not
   undo it. And the replace must not wipe what another device synced while the confirm was open.
   The server (record-server.test-helper.js) keeps records the way src/packages/db does; device B's
   push is `sendFrom`: the records its copy holds differently from what it last saw. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const ids = xs => (xs || []).map(x => x.id).sort()
const workout = (id, t) => ({ id, d: '2026-09-20', start: t - 3600e3, end: t, entries: [] })
const T = Date.now() - 86400e3

let srv, backup, other, seenByB
const doc = () => srv.doc()
beforeEach(async () => {
  localStorage.clear(); await reopen(); api.mockReset(); toast.mockReset()
  const uid = 'u-' + Math.random().toString(36).slice(2)
  // w1..w3 logged and synced; the backup holds them; w4 logged; then w2 deleted
  const synced = { ...clone(DEF), workouts: [workout('w1', T - 3e6), workout('w2', T - 2e6), workout('w3', T - 1e6)] }
  backup = clone(synced)
  srv = recordServer(api, synced)
  srv.write({ ...srv.doc(), workouts: [...synced.workouts, workout('w4', Date.now() - 5000)] }, Date.now() - 5000)
  srv.write({ ...srv.doc(), workouts: srv.doc().workouts.filter(w => w.id !== 'w2') }, Date.now() - 4000)
  srv.markInStep(uid)
  await reopen()
  useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, user: { id: uid }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
  // device B, in step too, then offline with an unsent workout
  seenByB = srv.seen()
  other = srv.doc()
  other.workouts.push(workout('w5', Date.now() - 1000))
})
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('a restored backup brings back what it holds, and it stays', () => {
  it('"Merge them in" restores a deleted workout, and B\'s unsent workout joins it', async () => {
    const c = await useStore.getState().importConflict(backup)
    useStore.getState().importBackup(backup, { merge: true, asked: c })
    await useStore.getState().pushState()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2', 'w3', 'w4'])
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3', 'w4'])
    srv.sendFrom(seenByB, other, Date.now() - 1000)   // B comes back online
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5'])
  })

  it('"Replace" restores it too, and a stale device with an unsent change does not delete it again', async () => {
    await useStore.getState().importConflict(backup)
    useStore.getState().importBackup(backup)
    await useStore.getState().pushState()
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3'])
    // RC review 2026-10-07: w4, which the replace dropped, must not come back from B's unsent
    // change, while w5, which only B knew of, stays.
    srv.sendFrom(seenByB, other, Date.now() - 1000)
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3', 'w5'])
  })

  it('"Replace" wins over another device\'s older unsent edit of an entry it replaces, not over a later one', async () => {
    // the server's w3 was corrected after the backup was made; B, offline, changed its note too
    srv.write({ ...doc(), workouts: doc().workouts.map(w => (w.id === 'w3' ? { ...w, note: 'server' } : w)) }, Date.now() - 3000)
    const { user } = useStore.getState()
    srv.markInStep(user.id)
    await reopen()
    useStore.setState({ user, ready: true })
    seenByB = srv.seen()
    other = doc()
    other.workouts.find(x => x.id === 'w3').note = 'B before'
    const bBefore = Date.now() - 500
    await useStore.getState().importConflict(backup)
    useStore.getState().importBackup(backup)
    await useStore.getState().pushState()
    srv.sendFrom(seenByB, other, bBefore)
    expect(doc().workouts.find(w => w.id === 'w3').note).toBeUndefined()   // the backup's w3, as it was
    // a change B makes after the replace, and a workout it logs then, still win
    const later = clone(other)
    later.workouts.find(x => x.id === 'w3').note = 'B after'
    later.workouts.push(workout('w7', Date.now() + 60000))
    srv.sendFrom(seenByB, later, Date.now() + 60000)
    expect(doc().workouts.find(w => w.id === 'w3').note).toBe('B after')
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3', 'w7'])
  })

  it('the backup\'s settings win over an older unsent setting change on another device', async () => {
    other.restSec = 45
    backup.restSec = 150
    await useStore.getState().importConflict(backup)
    useStore.getState().importBackup(backup)
    await useStore.getState().pushState()
    srv.sendFrom(seenByB, other, Date.now() - 1000)
    expect(doc().restSec).toBe(150)
  })

  it('a workout another device synced while the confirm was open is kept', async () => {
    await useStore.getState().importConflict(backup)
    srv.write({ ...doc(), workouts: [...doc().workouts, workout('w6', Date.now())] })   // while the sheet is open
    useStore.getState().importBackup(backup)
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    expect(ids(doc().workouts)).toEqual(['w1', 'w2', 'w3', 'w6'])
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2', 'w3', 'w6'])
  })
})
