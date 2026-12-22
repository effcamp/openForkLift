// @vitest-environment happy-dom

/* Structural Balance's per-role exercise choices (S.balanceOverrides) through the store's own
   sync paths. Each choice carries the time it was made, and "Use default exercise" is a stamped
   clear rather than a delete, so a conflict keeps whichever device chose last — a clear included —
   instead of handing the whole map to the copy that happened to be newer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { withOverride } from '../lib/structuralBalance.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, saved, useStore } from '../test/utils/saved.ts'

const DIPS = 'poliquin:dips'
const PULLUPS = 'atg:pullups'
const clone = value => JSON.parse(JSON.stringify(value))
const netError = () => new TypeError('Failed to fetch')
const USER = { id: 'user-1', name: 'One' }
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }
const signedIn = S => useStore.setState({ S, user: USER, ready: true, sync: { ...fresh } })
// The server holds `S` and this device agrees with it.
const inStep = async S => { const srv = recordServer(api, S); srv.markInStep(USER.id); await reopen(); signedIn(clone(S)); return srv }
// What the screen's "Change exercise" and "Use default exercise" write.
const choose = (key, id) => useStore.getState().update(s => { s.balanceOverrides = withOverride(s.balanceOverrides, key, id) })

beforeEach(async () => {
  localStorage.clear()
  await reopen({ owner: USER.id })
  api.mockReset(); toast.mockReset()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } })
})
afterEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } })
})

describe('a role chosen here and a conflict with the other device', () => {
  it('keeps the choice and the clear made here over the older ones the other device wrote', async () => {
    const srv = await inStep({ ...clone(DEF), balanceOverrides: { [PULLUPS]: { id: '0017', _ts: 90 } } })
    // The other device picked the dips machine before the choice here, then logged a set.
    const there = srv.doc()
    there.balanceOverrides[DIPS] = { id: '0251', _ts: 50 }
    srv.write(there, Date.now() - 1000)
    srv.write({ ...srv.doc(), restSec: 45, workouts: [{ id: 'w9', d: '2026-09-20', start: 1, entries: [] }] }, Date.now() + 60_000)
    choose(DIPS, '0009')
    choose(PULLUPS, null)

    await useStore.getState().pushState()
    await useStore.getState().pullState()

    for (const S of [srv.doc(), useStore.getState().S]) {
      expect(S.restSec).toBe(45)
      expect(S.workouts.map(w => w.id)).toEqual(['w9'])
      expect(S.balanceOverrides[DIPS].id).toBe('0009')             // chosen here, later
      expect(S.balanceOverrides[PULLUPS].id).toBe(null)            // cleared here, later
    }
  })

  it('takes the other device\'s choice when it was made after the one here', async () => {
    const srv = await inStep({ ...clone(DEF) })
    choose(DIPS, '0009')
    const mine = useStore.getState().S.balanceOverrides[DIPS]._ts
    srv.write({ ...srv.doc(), balanceOverrides: { [DIPS]: { id: '2364', _ts: mine + 1_000 } } }, Date.now() + 1_000)

    await useStore.getState().pushState()

    expect(srv.doc().balanceOverrides[DIPS].id).toBe('2364')
    expect(useStore.getState().S.balanceOverrides[DIPS].id).toBe('2364')
  })
})

describe('a role chosen before a forced sign-out', () => {
  it('is kept aside and comes back on the next sign-in over the server\'s older choice', async () => {
    await inStep({ ...clone(DEF) })

    choose(DIPS, '0009')
    const chosen = clone(useStore.getState().S.balanceOverrides[DIPS])
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 1 })

    api.mockReset()
    api.mockRejectedValue(netError())
    expect(await useStore.getState().signOut({ force: true })).toMatchObject({ owed: true, stashed: true })
    expect(useStore.getState().S.balanceOverrides).toEqual({})

    api.mockReset()
    const srv = recordServer(api, { ...clone(DEF), balanceOverrides: { [DIPS]: { id: '0251', _ts: 20 }, [PULLUPS]: { id: '0017', _ts: 30 } } })
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    await useStore.getState().pushState()

    for (const S of [useStore.getState().S, srv.doc()]) {
      expect(S.balanceOverrides[DIPS]).toEqual(chosen)
      expect(S.balanceOverrides[PULLUPS]).toEqual({ id: '0017', _ts: 30 })
    }
  })
})
