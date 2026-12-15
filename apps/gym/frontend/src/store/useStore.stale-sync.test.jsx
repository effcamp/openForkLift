// @vitest-environment happy-dom

/* A request belongs to the account it was made for. One started while account A was signed in
   and answered after this device moved on (another account signed in, the session ended,
   another tab signed out) must not touch what the device holds now: not its copy, not where it
   stands with the server, not the sync status, and it must not send anything in its name. A
   late answer used to fold A's server copy into B's and push the result under B's session.
   What A still owed is kept aside for A, as any account switch keeps it.

   Real store; the API is a mock whose every answer is held until the test lets it go, so each
   race happens in exactly one order. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test-utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => false }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d = '2026-10-01') => ({ id, d, start: 1, end: 2, entries: [] })
const ids = xs => (xs || []).map(x => x.id)
const A = { id: 'acct-a', name: 'anna' }
const B = { id: 'acct-b', name: 'bruno' }
const flush = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve() }

// Each account's server (record-server.test-helper.js), answering through its own mock.
const SERVER_A = { ...clone(DEF), unit: 'kg', workouts: [workout('a1')] }
const SERVER_B = { ...clone(DEF), unit: 'lb', restSec: 45, workouts: [workout('b1')] }
let servers
const serverOf = uid => servers[uid]
// Every call waits for the test: { path, method, body, uid (the account signed in when it was
// sent), resolve, reject }. answer(c) gives that account's server's own answer.
let calls = []
const pending = () => calls.filter(c => !c.done)
const isPull = c => c.method === 'GET' && c.path.startsWith('/api/gym/sync')
const call = method => pending().find(c => c.method === method && c.path.startsWith('/api/gym/sync'))
const answer = async (c, v) => {
  c.done = true
  if (v !== undefined) return c.resolve(v)
  try { c.resolve(await serverOf(c.uid).fn(c.path, c.opts)) } catch (e) { c.reject(e) }
}
const refuse = (c, e) => { c.done = true; c.reject(e) }
const sentSince = i => calls.slice(i).filter(c => c.method === 'POST').flatMap(c => c.body.changes)
// What a server answers for A's batch when A's server kept its own records: A's records, never B's.
const keptByA = c => ({ results: c.body.changes.map(ch => ({ opId: ch.opId, status: 'kept', record: { kind: 'workout', id: 'a-other', version: 3, seq: 9, ord: 5, deleted: false, data: workout('a-other', '2026-10-04') } })), cursor: 9 })
// Whatever is still waiting gets its server's answer, so nothing hangs into the next test.
async function drain() {
  for (let round = 0; round < 10 && pending().length; round++) {
    for (const c of pending()) await answer(c)
    await flush()
  }
}

// Signed in as A on a copy in step with A's server.
function asA() {
  serverOf('acct-a').markInStep('acct-a')
  localStorage.setItem('gym_owner', 'acct-a')
  useStore.setState({ S: { ...clone(DEF), ...serverOf('acct-a').doc() }, user: null, ready: true })
  useStore.getState().setUser(A)
}
// B signs in on this device and its sign-in settles on B's own server copy.
async function switchToB() {
  useStore.getState().setUser(B, { adopt: true })
  const adoption = useStore.getState().adoptProfile(async () => false)
  await flush()
  // A store that still waits on A's request before reading B's copy asks for it once that
  // request is answered; the test answers B's reads whenever they go out.
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      const g = pending().find(c => c.uid === 'acct-b' && isPull(c))
      if (g) await answer(g)
      await flush()
    }
    return adoption
  }
  return { adoption, settle }
}
const marker = () => JSON.parse(localStorage.getItem('gym_records'))
const stashFor = uid => Object.values(JSON.parse(localStorage.getItem('gym_stash') || '{}')).find(e => e.uid === uid)
const noneOfA = S => ids(S.workouts).filter(id => id.startsWith('a'))

beforeEach(() => {
  localStorage.clear()
  calls = []
  servers = {}
  for (const [uid, doc] of [['acct-a', SERVER_A], ['acct-b', SERVER_B]]) {
    const fn = vi.fn()
    servers[uid] = Object.assign(recordServer(fn, clone(doc)), { fn })
  }
  api.mockReset()
  api.mockImplementation((path, opts = {}) => new Promise((resolve, reject) => {
    calls.push({ path, opts, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null, uid: useStore.getState().user?.id, resolve, reject })
  }))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await drain()
  useStore.getState().setUser(null)
  await drain()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

describe('a push answered after another account signed in', () => {
  it('a 200 for A leaves B\'s records, status and copy alone, and A\'s change stays kept for A', async () => {
    asA()
    useStore.getState().update(s => { s.workouts.push(workout('a-new', '2026-10-02')) })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')
    expect(postA.body.changes.map(c => c.id)).toContain('a-new')

    const b = await switchToB()
    await b.settle()
    const before = marker()
    expect(before.owner).toBe('acct-b')
    const synced = useStore.getState().sync.lastSynced

    await answer(postA)
    await flush()
    const st = useStore.getState()
    expect(st.user.id).toBe('acct-b')
    expect(marker()).toEqual(before)
    expect(st.sync.lastSynced).toBe(synced)
    expect(noneOfA(st.S)).toEqual([])
    expect(ids(st.S.workouts)).toEqual(['b1'])
    // A's change was kept aside for A when B signed in, push or no push.
    expect(ids(stashFor('acct-a')?.state?.workouts)).toContain('a-new')
  })

  it('A\'s records in a late answer reach nothing of B\'s, and nothing of A\'s is sent under B', async () => {
    asA()
    useStore.getState().update(s => { s.workouts.push(workout('a-new', '2026-10-02')) })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')

    const b = await switchToB()
    await b.settle()
    const from = calls.length
    // B changes something of its own and pushes it.
    useStore.getState().update(s => { s.workouts.push(workout('b-new', '2026-10-03')) })
    useStore.getState().pushState()
    await flush()

    await answer(postA, keptByA(postA))
    await flush()
    await drain()

    const st = useStore.getState()
    expect(noneOfA(st.S)).toEqual([])
    expect(ids(st.S.workouts).sort()).toEqual(['b-new', 'b1'])
    const sent = sentSince(from)
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.filter(c => c.id.startsWith('a'))).toEqual([])
    expect(ids(stashFor('acct-a')?.state?.workouts)).toContain('a-new')
  })

  it('a failed push for A does not mark B\'s copy owed or its status failed', async () => {
    asA()
    useStore.getState().update(s => { s.restSec = 77 })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')
    const b = await switchToB()
    await b.settle()
    await drain()
    expect(useStore.getState().sync.status).toBe('ok')

    refuse(postA, Object.assign(new Error('Bad gateway'), { status: 502 }))
    await flush()
    const st = useStore.getState()
    expect(st.sync.status).toBe('ok')
    expect(st.sync.lastError).toBeNull()
    expect(localStorage.getItem('gym_dirty')).toBeNull()
    expect(st.unsyncedChanges().owed).toBe(false)
  })
})

describe('a pull answered after another account signed in', () => {
  it('A\'s records never reach B\'s copy, storage or pushes, and B adopts its own', async () => {
    asA()
    serverOf('acct-a').write({ ...serverOf('acct-a').doc(), workouts: [workout('a1'), workout('a-remote', '2026-10-05')] })
    useStore.getState().pullState()
    await flush()
    const getA = call('GET')
    const from = calls.length

    const b = await switchToB()
    await answer(getA)
    await flush()
    await b.settle()
    await drain()

    const st = useStore.getState()
    expect(st.user.id).toBe('acct-b')
    expect(noneOfA(st.S)).toEqual([])
    expect(ids(st.S.workouts)).toEqual(['b1'])
    expect(st.S.unit).toBe('lb')
    expect(marker().owner).toBe('acct-b')
    expect(Object.keys(marker().known).filter(k => k.startsWith('workout:a'))).toEqual([])
    expect(noneOfA(JSON.parse(localStorage.getItem('gym_state_v1')))).toEqual([])
    expect(sentSince(from).filter(c => c.id.startsWith('a'))).toEqual([])
  })

  it('B\'s sign-in reads its own copy at once instead of waiting for A\'s read', async () => {
    asA()
    useStore.getState().pullState()
    await flush()
    const getA = call('GET')
    useStore.getState().setUser(B, { adopt: true })
    const adoption = useStore.getState().adoptProfile(async () => false)
    await flush()
    const getB = pending().find(c => isPull(c) && c !== getA)
    expect(getB).toBeTruthy()
    await answer(getB)
    await adoption
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    await answer(getA)
    await flush()
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
  })

  it('a check for A answered under B starts nothing and confirms nothing', async () => {
    // A clock that moves on every read: a confirmation always stamps a new time, even inside one
    // real millisecond, so "confirmed" and "confirmed nothing" can be told apart.
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => ++now)
    asA()
    window.dispatchEvent(new Event('online'))   // checkRev(true)
    await flush()
    const getA = call('GET')
    expect(getA).toBeTruthy()
    const b = await switchToB()
    await b.settle()
    await drain()
    const lastSynced = useStore.getState().sync.lastSynced
    const from = calls.length
    getA.done = false
    await answer(getA, { records: [], cursor: 9, more: false })
    await flush()
    expect(calls.slice(from)).toEqual([])
    expect(useStore.getState().sync.lastSynced).toBe(lastSynced)
  })
})

describe('an adoption interrupted by another sign-in', () => {
  it('B gets its own adoption, and A\'s late answer neither applies A\'s copy nor ends B\'s hold', async () => {
    // A guest's copy; A signs in and its adoption is reading A's server copy.
    useStore.setState({ S: { ...clone(DEF), _ts: 50, workouts: [workout('g1')] }, user: null, ready: true })
    useStore.getState().setUser(A, { adopt: true })
    const adoptA = useStore.getState().adoptProfile(async () => false)
    await flush()
    const getA = call('GET')
    expect(getA).toBeTruthy()

    // Before that answer, B signs in on this device.
    useStore.getState().setUser(B, { adopt: true })
    const adoptB = useStore.getState().adoptProfile(async () => false)
    await flush()
    expect(adoptB).not.toBe(adoptA)
    const getB = pending().find(c => isPull(c) && c !== getA)
    expect(getB).toBeTruthy()

    await answer(getA)
    await flush()
    let st = useStore.getState()
    expect(noneOfA(st.S)).toEqual([])
    expect(st.sync.held).toBe(true)
    expect(JSON.parse(localStorage.getItem('gym_adopt'))).toMatchObject({ uid: 'acct-b' })
    expect(marker()?.owner).not.toBe('acct-a')
    await adoptA

    await answer(getB)
    await adoptB
    await drain()
    st = useStore.getState()
    expect(ids(st.S.workouts)).toEqual(['b1'])
    expect(st.sync.held).toBe(false)
    expect(marker().owner).toBe('acct-b')
    expect(sentSince(0).filter(c => c.id.startsWith('a'))).toEqual([])
    // The guest copy A's question was about is not dropped by the switch: kept aside for A.
    expect(ids(stashFor('acct-a')?.state?.workouts)).toContain('g1')
  })
})

describe('a request answered after the device was signed out', () => {
  it('the session ending (no user) drops a late answer without a retry', async () => {
    asA()
    useStore.getState().update(s => { s.workouts.push(workout('a-new', '2026-10-02')) })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')
    const before = marker()
    useStore.getState().setUser(null)   // what boot does on a 401
    const from = calls.length
    await answer(postA, keptByA(postA))
    await flush()
    expect(calls.slice(from)).toEqual([])
    expect(marker()?.known).toEqual(before.known)
    // The copy is still A's, with the change it owes A: signing in as A again sends it.
    expect(ids(useStore.getState().S.workouts)).toContain('a-new')
  })

  it('another tab signing out: a late 200 writes nothing over the signed-out copy\'s records', async () => {
    asA()
    useStore.getState().update(s => { s.restSec = 91 })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')
    // The other tab's sign-out: the owner goes first, then its wiped copy.
    localStorage.removeItem('gym_owner')
    localStorage.removeItem('gym_records')
    window.dispatchEvent(new StorageEvent('storage', { key: 'gym_owner', oldValue: 'acct-a', newValue: null }))
    expect(useStore.getState().user).toBeNull()
    await answer(postA)
    await flush()
    expect(localStorage.getItem('gym_records')).toBeNull()
    expect(localStorage.getItem('gym_synced_at')).toBeNull()
  })

  it('another tab signing out: a late answer with A\'s records takes nothing in and sends nothing', async () => {
    asA()
    useStore.getState().update(s => { s.restSec = 92 })
    useStore.getState().pushState()
    await flush()
    const postA = call('POST')
    localStorage.removeItem('gym_owner')
    window.dispatchEvent(new StorageEvent('storage', { key: 'gym_owner', oldValue: 'acct-a', newValue: null }))
    const from = calls.length
    await answer(postA, keptByA(postA))
    await flush()
    expect(calls.slice(from)).toEqual([])
    expect(noneOfA(useStore.getState().S)).toEqual([])
  })
})

describe('one account, nothing switched: sync as before', () => {
  it('a record the server kept comes into the copy, and what still differs goes up', async () => {
    asA()
    useStore.getState().update(s => { s.workouts.push(workout('a-new', '2026-10-02')) })
    const push = useStore.getState().pushState()
    await flush()
    await answer(call('POST'))
    await push
    expect(ids(serverOf('acct-a').doc().workouts).sort()).toEqual(['a-new', 'a1'])
    expect(useStore.getState().sync.status).toBe('ok')
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
  })

  it('a pull still takes what another device wrote', async () => {
    asA()
    serverOf('acct-a').write({ ...serverOf('acct-a').doc(), workouts: [workout('a1'), workout('a2')] })
    const pull = useStore.getState().pullState()
    await flush()
    await answer(call('GET'))
    await pull
    expect(ids(useStore.getState().S.workouts)).toEqual(['a1', 'a2'])
    expect(marker().cursor).toBe(serverOf('acct-a').cursor())
  })

  it('a push asked for while one is in flight still goes after it', async () => {
    asA()
    useStore.getState().update(s => { s.restSec = 61 })
    const first = useStore.getState().pushState()
    await flush()
    useStore.getState().update(s => { s.restSec = 62 })
    useStore.getState().pushState()
    await answer(call('POST'))
    await flush()
    const second = call('POST')
    expect(second.body.changes.find(c => c.id === 'restSec').data).toBe(62)
    await answer(second)
    await first
    await flush()
    expect(serverOf('acct-a').doc().restSec).toBe(62)
  })
})
