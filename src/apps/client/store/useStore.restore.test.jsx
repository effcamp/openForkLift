// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
// pushState reaches the toast through a lazy import of useUI (which imports this store) — the
// tests only need to see that it was asked, not a rendered toast.
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.ts'
import { DEF, hasData } from './profile/defaults.ts'
import { exerciseNameFor, t } from '@forklift/core/i18n'
import { checkProfile } from '../lib/saved-data.ts'
import { recordServer } from './record-server.test-helper.js'
import { SAVE, reopen, saved, savedCopy, useStore } from '../test/utils/saved.ts'

const clone = value => JSON.parse(JSON.stringify(value))
const routine = id => ({ id, name: id, ex: [] })
const workout = id => ({ id, d: '2026-09-01', entries: [] })
const httpError = status => Object.assign(new Error('HTTP ' + status), { status })
const rids = S => S.routines.map(r => r.id)
// Nothing of `owner`'s profile went to the server: no record names its routine or workout.
const noneOf = (srv, prefix) => srv.sent().filter(c => String(c.id).startsWith(prefix))

beforeEach(async () => {
  localStorage.clear(); await reopen()
  api.mockReset()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

afterEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

describe('the first pull and the pulls after it', () => {
  it('takes the server\'s records while keeping the workout running here', async () => {
    const active = { id: 'active-1', d: '2026-08-29', routineId: 'local', name: 'Local', entries: [] }
    const srv = recordServer(api, { ...clone(DEF), routines: [routine('remote')] })
    useStore.setState({ S: { ...clone(DEF), _ts: 10, active }, user: { id: 'user-1' }, ready: true })

    await useStore.getState().pullState()

    expect(rids(useStore.getState().S)).toEqual(['remote'])
    expect(useStore.getState().S.active).toEqual(active)
    await Promise.resolve()
    expect(savedCopy().active).toEqual(active)
    expect(srv.posts).toHaveLength(0)
  })

  it('the server\'s records win the first pull, and what only this copy has goes up after', async () => {
    const srv = recordServer(api, { ...clone(DEF), restSec: 60, routines: [routine('remote')] })
    useStore.setState({ S: { ...clone(DEF), _ts: 20, restSec: 150, routines: [routine('local')] }, user: { id: 'user-1' }, ready: true })

    await useStore.getState().pullState()

    expect(useStore.getState().S.restSec).toBe(60)
    expect(rids(useStore.getState().S).sort()).toEqual(['local', 'remote'])
    expect(rids(srv.doc()).sort()).toEqual(['local', 'remote'])
  })

  it('restores the server\'s profile over defaults when this copy is empty', async () => {
    recordServer(api, { ...clone(DEF), routines: [routine('remote')], workouts: [] })
    useStore.setState({ user: { id: 'user-1' }, ready: true })

    await useStore.getState().pullState()

    expect(rids(useStore.getState().S)).toEqual(['remote'])
    expect(useStore.getState().S.restSec).toBe(90)
  })

  // The app had 27 languages once; a profile from then still holds the one that was picked.
  it('loads a profile saved in another language, and shows it in English', async () => {
    const old = { ...clone(DEF), lang: 'de', langAuto: false, enParens: false, enOnly: true, routines: [routine('remote')] }
    recordServer(api, old)
    useStore.setState({ user: { id: 'user-1' }, ready: true })
    await useStore.getState().pullState()
    expect(rids(useStore.getState().S)).toEqual(['remote'])
    expect(t('{0} sets', 3)).toBe('3 sets')
    expect(exerciseNameFor({ id: '0025', n: 'barbell bench press' })).toBe('barbell bench press')

    // The copy saved on the phone, read at start.
    const { state, broken } = checkProfile(old)
    expect(broken).toEqual([])
    expect(state.routines).toEqual(old.routines)
  })

  it('keeps the local saved state when the pull fails', async () => {
    const srv = recordServer(api, { ...clone(DEF), routines: [routine('remote')] })
    srv.failing = new Error('offline')
    useStore.setState({ S: { ...clone(DEF), _ts: 10, routines: [routine('local')] }, user: { id: 'user-1' }, ready: true })

    await useStore.getState().pullState()

    expect(rids(useStore.getState().S)).toEqual(['local'])
    expect(srv.posts).toHaveLength(0)
  })

  // Device B logs a workout and pushes it; device A, which only read, takes it in and sends
  // nothing back over it.
  it('a copy that only took the server\'s records in sends nothing', async () => {
    const srv = recordServer(api, { ...clone(DEF), workouts: [workout('w1')] })
    useStore.setState({ S: clone(DEF), user: { id: 'user-1' }, ready: true })
    await useStore.getState().pullState()
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w1'])

    srv.write({ ...srv.doc(), workouts: [workout('w1'), workout('w2-from-B')] })
    await useStore.getState().pullState()

    expect(srv.posts).toHaveLength(0)
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w1', 'w2-from-B'])
  })
})

// The saved copy is owned by whoever last signed in on this device. An expired or revoked session
// only drops the user (boot's 401 path), so the data is still here when the next profile signs in.
describe('signing in as a different profile', () => {
  const active = { id: 'A-active', d: '2026-09-01', routineId: 'A', name: 'A', entries: [] }
  const signInAsAThenExpire = () => {
    useStore.getState().setUser({ id: 'A', name: 'A' })
    useStore.getState().replaceState({ ...clone(DEF), _ts: 20, routines: [routine('A-routine')], bodyweight: [{ d: '2026-09-01', kg: 80 }], active })
    useStore.getState().setUser(null)
    expect(hasData(useStore.getState().S)).toBe(true)
  }

  it('does not move the previous profile data into a brand-new account', async () => {
    signInAsAThenExpire()
    const srv = recordServer(api)

    useStore.getState().setUser({ id: 'B', name: 'B' })
    await useStore.getState().pullState()

    expect(noneOf(srv, 'A')).toEqual([])   // nothing of A's was pushed under B
    expect(srv.doc().routines).toEqual([])
    expect(useStore.getState().S.routines).toEqual([])
    expect(useStore.getState().S.bodyweight).toEqual([])
    expect(useStore.getState().S.active).toBeNull()
    expect(savedCopy().routines).toEqual([])
    expect(saved().owner).toBe('B')
  })

  it('adopts the new profile own state even when it is older or a push failed after expiry', async () => {
    signInAsAThenExpire()
    const srv = recordServer(api, { ...clone(DEF), routines: [routine('B-routine')] })

    useStore.getState().setUser({ id: 'B', name: 'B' })
    await useStore.getState().pullState()

    expect(noneOf(srv, 'A')).toEqual([])
    expect(useStore.getState().S.routines.map(r => r.id)).toEqual(['B-routine'])
    expect(useStore.getState().S.active).toBeNull()   // A's in-progress workout is not carried over
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
  })

  it('the same profile signing in again keeps and pushes its own local copy', async () => {
    signInAsAThenExpire()
    const srv = recordServer(api, { ...clone(DEF), routines: [routine('remote')] })

    useStore.getState().setUser({ id: 'A', name: 'A' })
    await useStore.getState().pullState()

    expect(rids(srv.doc()).sort()).toEqual(['A-routine', 'remote'])
    expect(useStore.getState().S.active).toEqual(active)
  })

  it('guest data built after a sign-out still moves into a newly created profile', async () => {
    const srv = recordServer(api, null, { fallback: async () => ({}) })
    useStore.getState().setUser({ id: 'A', name: 'A' })
    await useStore.getState().pullState()
    await useStore.getState().signOut()
    expect(saved().owner).toBe('')
    expect(hasData(useStore.getState().S)).toBe(false)

    useStore.getState().update(s => { s.routines.push(routine('guest')) }, false)
    const sentBefore = srv.sent().length
    useStore.getState().setUser({ id: 'B', name: 'B' })
    expect(hasData(useStore.getState().S)).toBe(true)   // what the register sheet checks before pushing
    await useStore.getState().pushState()

    expect(srv.sent().slice(sentBefore).filter(c => c.kind === 'routine').map(c => c.id)).toEqual(['guest'])
  })
})

describe('push failures', () => {
  it('says once that the server refused the upload as too large, and keeps the copy owed', async () => {
    const srv = recordServer(api)
    useStore.setState({ S: { ...clone(DEF), routines: [routine('local')] }, user: { id: 'user-1' }, ready: true })

    srv.failing = httpError(401)
    await useStore.getState().pushState()
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    expect(toast).not.toHaveBeenCalled()

    srv.failing = httpError(413)
    await useStore.getState().pushState()
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1))
    expect(toast.mock.calls[0][0]).toMatch(/too large/)
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)

    await useStore.getState().pushState()
    await new Promise(r => setTimeout(r, 0))
    expect(toast).toHaveBeenCalledTimes(1)

    // A push that goes through ends the streak: the next refusal is news again.
    srv.failing = null
    await useStore.getState().pushState()
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    useStore.getState().update(s => { s.restSec = 75 }, false)
    srv.failing = httpError(413)
    await useStore.getState().pushState()
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(2))
  })
})

describe('a save this device refuses', () => {
  // localStorage throwing (a device genuinely full, a private window with next to no quota) used
  // to take the change with it: persist wrote before it told the store, so Finish just did
  // nothing at all and said nothing either.
  const refusingStorage = () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const store = globalThis.localStorage
    const guard = new Proxy(store, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (prop === 'setItem') return (key, v) => { if (key === SAVE) throw new DOMException('quota', 'QuotaExceededError'); return store.setItem(key, v) }
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
    Object.defineProperty(globalThis, 'localStorage', { value: guard, configurable: true })
    return () => Object.defineProperty(globalThis, 'localStorage', real)
  }

  it('keeps the change, marks it owed to the server, and says so until a save works again', async () => {
    useStore.setState({ S: clone(DEF), user: { id: 'user-1' }, ready: true, unsaved: false })
    api.mockResolvedValue({})
    const undo = refusingStorage()
    try {
      useStore.getState().update(s => { s.workouts.push(workout('logged-with-no-room')) }, false)
      await Promise.resolve()
      expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['logged-with-no-room'])
      expect(useStore.getState().unsyncedChanges().owed).toBe(true)
      expect(useStore.getState().unsaved).toBe(true)
      useStore.getState().update(s => { s.restSec = 120 }, false)
      await Promise.resolve()
      expect(useStore.getState().S.restSec).toBe(120)
      expect(useStore.getState().unsaved).toBe(true)
    } finally { undo() }
    useStore.getState().update(s => { s.restSec = 90 }, false)
    await Promise.resolve()
    expect(savedCopy().restSec).toBe(90)
    expect(useStore.getState().unsaved).toBe(false)
  })
})
