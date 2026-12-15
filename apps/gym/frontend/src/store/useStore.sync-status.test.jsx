// @vitest-environment happy-dom

/* What the store tells the screens about the server (`sync`, `syncNow`, `unsyncedChanges`), and
   the rule that signing out never loses a change silently: it refuses while anything is
   owed, keeps the owed copy aside when told to go ahead anyway, and brings it back on the next
   sign-in to the same server and account. Signing in again to the account this copy already
   belongs to merges instead of asking. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: vi.fn((await import('../test-utils/trpc.ts')).trpcOverRest(api)), setRemoteAuth: vi.fn() }
})
const { toast, stopRest, abandonWork } = vi.hoisted(() => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast, stopRest, abandonWork }) } }))

import { api, trpcFetch } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = value => JSON.parse(JSON.stringify(value))
const workout = (id, d = '2026-09-01') => ({ id, d, start: 1, entries: [] })
const routine = (id, reps = 10) => ({ id, name: id, ex: [{ id: 'bench', sets: 3, reps }] })
const httpError = (status, data = {}) => Object.assign(new Error(data.error || 'HTTP ' + status), { status, data })
const netError = () => new TypeError('Failed to fetch')
const ids = xs => (xs || []).map(x => x.id)
const paths = () => api.mock.calls.map(([p, o]) => (o?.method || 'GET') + ' ' + p)
const USER = { id: 'user-1', name: 'One' }
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }
const signedIn = (S, extra = {}) => useStore.setState({ S, user: USER, ready: true, sync: { ...fresh }, ...extra })
// The server (record-server.test-helper.js) holds `S`, and this device is in step with it.
// Requests the store makes besides sync answer `{ ok: true }`.
let srv
const serving = (S = null) => { api.mockReset(); srv = recordServer(api, S, { fallback: async () => ({ ok: true }) }); return srv }
const inStepWith = S => { serving(S); srv.markInStep(USER.id); signedIn({ ...clone(DEF), ...srv.doc() }); return srv }

// config goes back to null as well: a boot test leaves a pre-sign-in copy behind (no `coach`
// key), and setUser re-asks /api/config for such a copy (#249), which would take the next test's
// queued answer meant for its pull.
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('gym_owner', USER.id)
  api.mockReset(); toast.mockReset()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})

describe('sync status', () => {
  it('ok, with the time, once a check finds this device and the server in step — and that time is kept', async () => {
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    window.dispatchEvent(new Event('online'))   // the check the poll and a focus also run
    await vi.waitFor(() => expect(useStore.getState().sync.status).toBe('ok'))

    expect(srv.pulls).toHaveLength(1)
    expect(srv.posts).toHaveLength(0)
    const { sync } = useStore.getState()
    expect(sync.lastSynced).toBeGreaterThan(0)
    expect(Number(localStorage.getItem('gym_synced_at'))).toBe(sync.lastSynced)
  })

  it('offline, error with the HTTP status, and refused — each from the failure that caused it', async () => {
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    useStore.getState().update(s => { s.restSec = 61 })

    srv.failing = netError()
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ status: 'offline', pending: true, lastError: { status: 0, code: 'network' } })

    srv.failing = httpError(500)
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ status: 'error', offline: false, pending: true, lastError: { status: 500, code: 'http' } })

    srv.failing = httpError(502)
    await useStore.getState().pushState()
    expect(useStore.getState().sync.lastError).toEqual({ status: 502, code: 'http' })   // a new code is news

    srv.failing = httpError(401)
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', auth: true, pending: true, lastError: { status: 401, code: 'auth' } })
    expect(localStorage.getItem('gym_dirty')).toBe('1')

    srv.failing = null
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', auth: false, offline: false, pending: false, lastError: null })
  })

  it('a refused pull says so and leaves the copy, what it agreed with the server and the user alone', async () => {
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    const marker = localStorage.getItem('gym_records')
    srv.failing = httpError(401)
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(useStore.getState().sync.status).toBe('auth'))
    expect(useStore.getState().user).toEqual(USER)
    expect(localStorage.getItem('gym_records')).toBe(marker)
  })

  it('pending when a change is owed and nothing has failed yet; local without an account', () => {
    signedIn({ ...clone(DEF), _ts: 100 }, { sync: { ...fresh, pending: true } })
    useStore.getState().setUser(USER)   // any update recomputes it
    expect(useStore.getState().sync.status).toBe('pending')
    useStore.getState().setUser(null)
    expect(useStore.getState().sync.status).toBe('local')
  })

  it('syncNow sends the change waiting in the debounce, checks the server, and answers with the result', async () => {
    vi.useFakeTimers()
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    useStore.getState().update(s => { s.restSec = 30 })

    const result = await useStore.getState().syncNow()

    expect(srv.sent().map(c => c.id)).toEqual(['restSec'])
    expect(srv.pulls.length).toBeGreaterThan(0)
    expect(srv.doc().restSec).toBe(30)
    expect(result).toMatchObject({ status: 'ok', pending: false })
    expect(result.lastSynced).toBeGreaterThan(0)
  })

  it('syncNow without an account answers local and asks nothing', async () => {
    expect(await useStore.getState().syncNow()).toMatchObject({ status: 'local' })
    expect(api).not.toHaveBeenCalled()
  })
})

describe('the web boot', () => {
  const boot = async (me, user = USER) => {
    api.mockImplementation(async path => {
      if (path === '/api/config') return { allow_guest: true }
      if (path === '/api/me') return me()
      throw new Error('unexpected ' + path)
    })
    useStore.setState({ user, ready: false })
    await useStore.getState().boot()
  }

  it('a session that ended goes back to sign-in, keeps the copy with its owner, and says why', async () => {
    useStore.setState({ S: { ...clone(DEF), _ts: 100, workouts: [workout('w1')] } })
    await boot(() => { throw httpError(401) })
    expect(useStore.getState().user).toBeNull()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(localStorage.getItem('gym_owner')).toBe(USER.id)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', lastError: { status: 401 } })
    useStore.getState().setGuest(true)   // "Continue without account"
    expect(useStore.getState().sync.status).toBe('local')
  })

  it('a reload after that still says so while the copy owes its account changes, guest or not', async () => {
    useStore.setState({ S: { ...clone(DEF), _ts: 100, workouts: [workout('w1')] } })
    localStorage.setItem('gym_dirty', '1')
    await boot(() => { throw httpError(401) }, null)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true, lastError: { status: 401 } })

    // A browser has no guest mode any more: one left from before is ended at boot, so the copy
    // still says it owes its account.
    useStore.getState().setGuest(true)
    await boot(() => { throw httpError(401) }, null)
    expect(useStore.getState().isGuest()).toBe(false)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true })
  })

  it('a reload with nothing owed is simply signed out', async () => {
    useStore.setState({ S: { ...clone(DEF), _ts: 100, workouts: [workout('w1')] } })
    await boot(() => { throw httpError(401) }, null)
    expect(useStore.getState().sync.status).toBe('local')
  })

  it('a page in front that answers for the server is an error, not a sign-out', async () => {
    await boot(() => { throw Object.assign(new Error('not ForkLift data'), { status: 200, code: 'bad-response' }) })
    expect(useStore.getState().user).toEqual(USER)
    expect(useStore.getState().sync).toMatchObject({ status: 'error', lastError: { status: 200, code: 'bad-response' } })
  })

  // Every guest start printed "GET /api/me 401" in the browser console (round 1.4.5, P5): the
  // session cookie is HttpOnly, so the app had to ask to learn nobody is signed in. A server from
  // v1.4.5 says so in /api/config (`signed_in`), the request boot makes first anyway.
  describe('with a server that says whether anyone is signed in', () => {
    const bootWith = async (config, me, user = null) => {
      api.mockReset()
      trpcFetch.mockClear()
      api.mockImplementation(async path => {
        if (path === '/api/config') return config
        if (path === '/api/me') return me()
        if (path === '/api/data') return { state: null, rev: 0 }
        throw new Error('unexpected ' + path)
      })
      useStore.setState({ user, ready: false, config: null })
      await useStore.getState().boot()
    }
    const never = () => { throw new Error('/api/me must not be asked') }

    it('a guest start does not ask /api/me at all', async () => {
      useStore.getState().setGuest(true)
      await bootWith({ allow_guest: true, signed_in: false }, never)
      expect(paths()).toEqual(['GET /api/config'])
      expect(useStore.getState()).toMatchObject({ user: null, ready: true })
      expect(useStore.getState().sync.status).toBe('local')
    })

    it('nobody signed in and no guest either: the sign-in screen, with no request refused', async () => {
      await bootWith({ allow_guest: true, signed_in: false }, never)
      expect(paths()).toEqual(['GET /api/config'])
      expect(useStore.getState()).toMatchObject({ user: null, ready: true })
    })

    it('a session that ended is still told as one: the copy stays with its owner and the screen says why', async () => {
      useStore.setState({ S: { ...clone(DEF), _ts: 100, workouts: [workout('w1')] } })
      await bootWith({ allow_guest: true, signed_in: false }, () => { throw httpError(401) }, USER)
      expect(trpcFetch).toHaveBeenCalledTimes(1)
      expect(useStore.getState().user).toBeNull()
      expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
      expect(localStorage.getItem('gym_owner')).toBe(USER.id)
      expect(useStore.getState().sync).toMatchObject({ status: 'auth', lastError: { status: 401 } })
    })

    it('signed in: /api/me is asked as always', async () => {
      await bootWith({ allow_guest: true, signed_in: true, coach: null }, () => ({ user: USER }))
      expect(paths().slice(0, 2)).toEqual(['GET /api/config', 'GET /api/me'])
      expect(useStore.getState().user).toEqual(USER)
      expect(trpcFetch.mock.calls.slice(0, 2).map(([url]) => url.split('?')[0])).toEqual(['/api/trpc/system.config', '/api/trpc/auth.me'])
    })

    it('a browser that has an account asks both in one request', async () => {
      await bootWith({ allow_guest: true, signed_in: true }, () => ({ user: USER }), USER)
      // Apart from the sync that follows, which is always a request of its own.
      const asked = trpcFetch.mock.calls.map(c => c[0].split('?')[0]).filter(u => !u.includes('/sync.'))
      expect(asked).toHaveLength(1)
      expect(asked[0]).toBe('/api/trpc/system.config,auth.me')
      expect(useStore.getState().user).toEqual(USER)
    })

    it('a server from before tRPC is asked over REST, and starts and signs out as before', async () => {
      const before = trpcFetch.getMockImplementation()
      trpcFetch.mockImplementation(async () => { throw Object.assign(new Error('older server'), { status: 404, code: 'no-trpc' }) })
      try {
        await bootWith({ allow_guest: true, signed_in: true }, () => ({ user: USER }), USER)
        expect(paths().slice(0, 2)).toEqual(['GET /api/config', 'GET /api/me'])
        expect(useStore.getState()).toMatchObject({ user: USER, config: { signed_in: true } })

        serving()
        await useStore.getState().signOut({ force: true })
        expect(paths()).toContain('POST /api/logout')
        expect(localStorage.getItem('gym_logout_owed')).toBeNull()
      } finally {
        trpcFetch.mockImplementation(before)
      }
    })

    // The other direction: this app against a server from before the flag, or one that did not
    // answer /api/config. Only a plain `false` skips the question.
    it.each([
      ['a server from before the flag', { allow_guest: true }],
      ['a flag that is not a boolean', { allow_guest: true, signed_in: null }],
      ['a config that could not be read', null]
    ])('%s is asked as before, and its 401 still signs out', async (_, config) => {
      await bootWith(config, () => { throw httpError(401) }, USER)
      expect(paths()).toEqual(['GET /api/config', 'GET /api/me'])
      expect(useStore.getState().user).toBeNull()
      await bootWith(config, () => ({ user: USER }))
      expect(useStore.getState().user).toEqual(USER)
    })
  })
})

describe('signing out never loses a change silently', () => {
  const owedCopy = () => inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
  const sync = () => api.mock.calls.filter(([p]) => p.startsWith('/api/gym/sync')).length

  it('refuses while a change is owed, says how many, and wipes nothing', async () => {
    owedCopy()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-02')); s.restSec = 61 })
    api.mockClear()
    srv.failing = netError()

    const r = await useStore.getState().signOut()

    expect(r).toEqual({ owed: true, count: 2 })
    expect(useStore.getState().user).toEqual(USER)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
    expect(JSON.parse(localStorage.getItem('gym_state_v1')).workouts).toHaveLength(2)
    expect(paths()).toEqual(['POST /api/gym/sync'])   // the retry, and no /api/logout
  })

  it('goes ahead once the retry lands', async () => {
    owedCopy()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-02')) })
    api.mockClear()
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    expect(useStore.getState().user).toBeNull()
    expect(paths()).toEqual(['POST /api/gym/sync', 'POST /api/logout'])
  })

  it('"sign out anyway" keeps the owed copy aside and brings it back on the next sign-in to this account', async () => {
    owedCopy()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-02')) })
    srv.failing = netError()

    const r = await useStore.getState().signOut({ force: true })
    expect(r).toEqual({ owed: true, count: 1, stashed: true })
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    const stash = JSON.parse(localStorage.getItem('gym_stash'))
    expect(Object.values(stash).map(e => [e.uid, ids(e.state.workouts)])).toEqual([[USER.id, ['w1', 'w2']]])
    expect(await useStore.getState().keptChanges()).toEqual([{ server: location.origin, uid: USER.id, name: 'One', at: expect.any(Number) }])

    // Another account signs in here first: the stash is not theirs.
    serving({ ...clone(DEF), workouts: [workout('b1')] })
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    await useStore.getState().adoptProfile(async () => false)
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(localStorage.getItem('gym_stash')).not.toBeNull()
    await useStore.getState().signOut()

    // The account comes back — the stash is merged into what the server has, and pushed.
    serving({ ...clone(DEF), workouts: [workout('w1'), workout('w-phone', '2026-09-03')] })
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    await useStore.getState().pushState()

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2', 'w-phone'])
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2', 'w-phone'])
    expect(localStorage.getItem('gym_stash')).toBeNull()
    expect(await useStore.getState().keptChanges()).toEqual([])
  })

  it('"sign out everywhere" follows the same rule, before it asks the server for anything', async () => {
    owedCopy()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-02')) })
    api.mockClear()
    srv.failing = netError()
    expect(await useStore.getState().signOutAll()).toEqual({ owed: true, count: 1 })
    expect(paths()).toEqual(['POST /api/gym/sync'])
    expect(useStore.getState().user).toEqual(USER)
  })

  it('a workout running with nothing owed is kept on this device and back on the next sign-in', async () => {
    owedCopy()
    useStore.getState().update(s => { s.active = { id: 'run', start: 5, entries: [{ id: 'squat', sets: [{ w: 100, r: 5, done: true }] }] } })
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    expect(useStore.getState().S.active).toBeNull()
    const stash = Object.values(JSON.parse(localStorage.getItem('gym_stash')))
    expect(stash.map(e => [e.uid, e.state.active?.id, ids(e.state.workouts)])).toEqual([[USER.id, 'run', []]])

    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    expect(useStore.getState().S.active?.id).toBe('run')
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(true)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(localStorage.getItem('gym_stash')).toBeNull()
  })

  it('stops the rest and the hold before the logout request, so the push can still be called off', async () => {
    owedCopy()
    api.mockClear(); stopRest.mockClear(); abandonWork.mockClear()
    await useStore.getState().signOut()
    expect(stopRest).toHaveBeenCalledTimes(1)
    expect(abandonWork).toHaveBeenCalledTimes(1)
    const logout = api.mock.calls.findIndex(([p]) => p === '/api/logout')
    expect(stopRest.mock.invocationCallOrder[0]).toBeLessThan(api.mock.invocationCallOrder[logout])

    owedCopy()
    api.mockClear(); stopRest.mockClear()
    await useStore.getState().signOutAll()
    const all = api.mock.calls.findIndex(([p]) => p === '/api/logout/all')
    expect(stopRest.mock.invocationCallOrder[0]).toBeLessThan(api.mock.invocationCallOrder[all])
  })

  it('unsyncedChanges says nothing is owed when nothing is', async () => {
    owedCopy()
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: false, count: 0 })
  })
})

describe('a sign-out the server did not answer', () => {
  // A copy in step with the server: nothing owed, so the sign-out goes ahead at once.
  const inStep = async () => { inStepWith({ ...clone(DEF), workouts: [workout('w1')] }); api.mockClear() }

  // The session cookie is HttpOnly: only the server's answer to /api/logout takes it out of the
  // browser. A sign-out that could not reach the server left it there, still valid, and the next
  // boot's /api/me signed the browser back in with no passkey — on a shared computer, into the
  // account the last person signed out of.
  it('a sign-out the server never heard is finished on the next boot, and until then nothing signs the browser back in', async () => {
    await inStep()
    srv.failing = netError()
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    expect(useStore.getState().user).toBeNull()
    expect(localStorage.getItem('gym_logout_owed')).toBe('1')

    // Still unreachable: the old session is not even asked about.
    api.mockReset()
    api.mockImplementation(async (path, o) => {
      if (path === '/api/config') return { allow_guest: true }
      if (path === '/api/logout') throw httpError(502)
      if (path === '/api/me') return { user: USER }
      throw new Error('unexpected ' + path)
    })
    useStore.setState({ ready: false, config: null })
    await useStore.getState().boot()
    expect(paths()).toEqual(['GET /api/config', 'POST /api/logout'])
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().ready).toBe(true)
    expect(localStorage.getItem('gym_logout_owed')).toBe('1')

    // The server answers again: the logout goes first, and /api/me finds nobody.
    api.mockReset()
    api.mockImplementation(async path => {
      if (path === '/api/config') return { allow_guest: true }
      if (path === '/api/logout') return { ok: true }
      if (path === '/api/me') throw httpError(401)
      throw new Error('unexpected ' + path)
    })
    useStore.setState({ ready: false, config: null })
    await useStore.getState().boot()
    expect(paths()).toEqual(['GET /api/config', 'POST /api/logout', 'GET /api/me'])
    expect(useStore.getState().user).toBeNull()
    expect(localStorage.getItem('gym_logout_owed')).toBeNull()
  })

  it('signing in again replaces the cookie a failed sign-out left behind, so the next boot asks /api/me as usual', async () => {
    await inStep()
    srv.failing = netError()
    await useStore.getState().signOut()
    expect(localStorage.getItem('gym_logout_owed')).toBe('1')
    useStore.getState().setUser(USER)   // a passkey or password sign-in
    expect(localStorage.getItem('gym_logout_owed')).toBeNull()
  })
})

describe('signing in again to the account this copy belongs to', () => {
  // A browser whose session ended mid-week: the copy is still here with its owner, in step with
  // the server as it was then, and owes the server a workout, a routine edit and a setting.
  const then = { ...clone(DEF), restSec: 90, routines: [routine('push', 10)], workouts: [workout('w1')] }
  const sessionEnded = (mine = { restSec: 60, routines: [routine('push', 15), routine('new-plan', 8)], workouts: [workout('w1'), workout('w-week', '2026-09-18')] }) => {
    serving(clone(then))
    srv.markInStep(USER.id)
    useStore.setState({ S: { ...clone(DEF), ...srv.doc(), ...mine }, ready: true })
    // meanwhile the phone logged a workout
    srv.write({ ...srv.doc(), workouts: [workout('w1'), workout('w-phone', '2026-09-17')] }, Date.now() - 60_000)
  }

  it('sends what it kept and takes what the server has — no question asked', async () => {
    sessionEnded()
    const ask = vi.fn(async () => false)
    useStore.getState().setUser(USER)
    const r = await useStore.getState().adoptProfile(ask)

    expect(ask).not.toHaveBeenCalled()
    expect(r).toMatchObject({ adopted: true, merged: true })
    for (const S of [useStore.getState().S, srv.doc()]) {
      expect(ids(S.workouts).sort()).toEqual(['w-phone', 'w-week', 'w1'])
      expect(ids(S.routines).sort()).toEqual(['new-plan', 'push'])
      expect(S.routines.find(r => r.id === 'push').ex[0].reps).toBe(15)
      expect(S.restSec).toBe(60)
    }
    expect(localStorage.getItem('gym_dirty')).toBeNull()
  })

  it('a copy with nothing of its own since takes the server\'s as it is', async () => {
    serving({ ...clone(DEF), workouts: [workout('w1'), workout('gone', '2026-09-02')] })
    srv.markInStep(USER.id)
    useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, ready: true })
    srv.write({ ...srv.doc(), workouts: [workout('w1'), workout('w-phone', '2026-09-17')] })
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-phone'])   // deleted elsewhere: stays deleted
    expect(srv.posts).toHaveLength(0)
  })

  it('a copy without an owner (a guest joining an account) still gets the question', async () => {
    localStorage.removeItem('gym_owner')
    serving({ ...clone(DEF), workouts: [workout('w1'), workout('w-phone', '2026-09-17')] })
    useStore.setState({ S: { ...clone(DEF), _ts: 900, workouts: [workout('guest', '2026-09-11')] }, ready: true })
    const ask = vi.fn(async () => false)
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(ask)
    expect(ask).toHaveBeenCalledWith({ workouts: 1, bodyweight: 0, customEx: 0 })
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-phone'])
  })
})

describe('another account signing in on a copy that still owes the first', () => {
  const twos = () => serving({ ...clone(DEF), workouts: [workout('b1')] })
  const owesOne = (extra = {}) => {
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    useStore.getState().update(s => { s.workouts.push({ ...workout('w-week', '2026-09-18'), ...extra }) })
  }

  it('keeps what the first account was owed aside for it — nothing of it goes into the new account — and gives it back when that account returns', async () => {
    owesOne()
    const ones = srv
    twos()
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    await useStore.getState().adoptProfile(async () => false)

    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(srv.sent().filter(c => c.id.startsWith('w'))).toEqual([])
    expect(await useStore.getState().keptChanges()).toEqual([{ server: location.origin, uid: USER.id, name: 'One', at: expect.any(Number) }])
    expect(await useStore.getState().signOut()).toEqual({ owed: false })

    api.mockReset()
    srv = recordServer(api, ones.doc(), { fallback: async () => ({ ok: true }) })
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    await useStore.getState().pushState()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-week'])
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w-week'])
    expect(await useStore.getState().keptChanges()).toEqual([])
  })

  it('on a device with no room for a second copy beside the first, the copy makes room for what it owed', async () => {
    owesOne({ note: 'x'.repeat(20000) })
    // A quota: room for one copy of this profile and a little more, never for two.
    const used = () => Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0)
    const quota = used() + 5000
    const setItem = localStorage.setItem.bind(localStorage)
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      const prev = localStorage.getItem(k)
      if (used() - (prev == null ? 0 : k.length + prev.length) + k.length + String(v).length > quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      return setItem(k, v)
    })
    try {
      twos()
      useStore.getState().setUser({ id: 'user-2', name: 'Two' })
      await useStore.getState().adoptProfile(async () => false)
    } finally { full.mockRestore() }

    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(await useStore.getState().keptChanges()).toEqual([{ server: location.origin, uid: USER.id, name: 'One', at: expect.any(Number) }])
    expect(ids(JSON.parse(localStorage.getItem('gym_stash'))[location.origin + '|' + USER.id].state.workouts)).toEqual(['w1', 'w-week'])
  })

  it('names the first account, also when its session had already ended, and says when the kept changes move', async () => {
    useStore.getState().setUser(USER)
    owesOne()
    const ones = srv
    useStore.getState().setUser(null)   // what the boot does when the server ended the session

    const before = useStore.getState().keptRev
    twos()
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    await useStore.getState().adoptProfile(async () => false)
    expect(await useStore.getState().keptChanges()).toEqual([{ server: location.origin, uid: USER.id, name: 'One', at: expect.any(Number) }])
    expect(useStore.getState().keptRev).toBeGreaterThan(before)

    const listed = useStore.getState().keptRev
    api.mockReset()
    srv = recordServer(api, ones.doc(), { fallback: async () => ({ ok: true }) })
    useStore.getState().setUser(USER)
    await useStore.getState().adoptProfile(async () => false)
    expect(await useStore.getState().keptChanges()).toEqual([])
    expect(useStore.getState().keptRev).toBeGreaterThan(listed)
  })

  it('a copy that owes nothing is replaced as before, with nothing kept', async () => {
    inStepWith({ ...clone(DEF), workouts: [workout('w1')] })
    twos()
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    await useStore.getState().adoptProfile(async () => false)
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(await useStore.getState().keptChanges()).toEqual([])
  })
})
