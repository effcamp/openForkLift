// @vitest-environment happy-dom

/* Two devices, one account, syncing records (root docs/design/SYNC.md): a pull takes what another device
   wrote, a change goes out as the records it touched, both sides' changes survive, a deletion
   stays deleted, the later edit of one record wins; nothing pushes before boot has pulled, a push
   waiting in the debounce goes before a pull, and coming back to the tab pulls. The fake server
   (record-server.test-helper.js) keeps records the way src/packages/db does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { editCompletedSession } from '../lib/session-edit.ts'
import { recordServer } from './record-server.test-helper.js'
import { effectiveRoutineIds } from '@forklift/core/history'
import { planDay } from '@forklift/core/day-plans'

const clone = value => JSON.parse(JSON.stringify(value))
const routine = id => ({ id, name: id, ex: [] })
const workout = (id, d = '2026-09-01') => ({ id, d, start: 1, entries: [] })
const httpError = (status, data) => Object.assign(new Error(data?.error || 'HTTP ' + status), { status, data })
// A new account for every test: the store keeps what it agreed with the server per account.
let uid = 'user-0'
const signedIn = (S, extra = {}) => useStore.setState({ S, user: { id: uid }, ready: true, ...extra })
const ids = list => list.map(x => x.id)
// This device in step with the server: the first pull, with nothing of its own.
async function inStep(server, S = server.doc()) {
  signedIn({ ...clone(DEF), ...clone(S) })
  await useStore.getState().pullState()
  server.posts.length = 0
}

beforeEach(() => {
  uid = 'user-' + Math.random().toString(36).slice(2)
  localStorage.clear()
  api.mockReset()
  toast.mockReset()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

describe('pull and push', () => {
  it('takes what another device wrote, keeping the workout running here', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('w1')] })
    await inStep(server)
    useStore.setState({ S: { ...useStore.getState().S, active: { id: 'running' } } })
    server.write({ ...server.doc(), workouts: [workout('w1'), workout('w2', '2026-09-02')] })

    await useStore.getState().pullState()

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
    expect(useStore.getState().S.active).toEqual({ id: 'running' })
    expect(server.sent()).toHaveLength(0)
    expect(useStore.getState().sync.status).toBe('ok')
  })

  it('sends nothing when neither side moved', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('w1')] })
    await inStep(server)
    server.posts.length = 0

    await useStore.getState().pullState()

    expect(server.sent()).toHaveLength(0)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
  })

  it('a change goes out as the one record it touched', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('w1')], restSec: 60 })
    await inStep(server)

    useStore.getState().update(s => { s.restSec = 75 }, false)
    await useStore.getState().pushState()

    expect(server.sent().map(c => [c.kind, c.id])).toEqual([['setting', 'restSec']])
    expect(server.doc().restSec).toBe(75)
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })

  it('both sides changed: both changes are on both sides', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('w1')], restSec: 60 })
    await inStep(server)
    server.write({ ...server.doc(), workouts: [workout('w1'), workout('from-phone', '2026-09-02')] })
    useStore.getState().update(s => { s.restSec = 75 }, false)

    await useStore.getState().pullState()

    expect(ids(server.doc().workouts)).toEqual(['w1', 'from-phone'])
    expect(server.doc().restSec).toBe(75)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'from-phone'])
    expect(useStore.getState().S.restSec).toBe(75)
  })

  it('a first pull takes the server\'s profile, and what only this device has goes up', async () => {
    const server = recordServer(api, { ...clone(DEF), routines: [routine('remote')] })
    signedIn({ ...clone(DEF), _ts: 500, routines: [routine('local')] })

    await useStore.getState().pullState()

    expect(ids(server.doc().routines).sort()).toEqual(['local', 'remote'])
    expect(ids(useStore.getState().S.routines).sort()).toEqual(['local', 'remote'])
  })

  it('a 401 on pull leaves the copy and the user alone and says so', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('w1')] })
    await inStep(server)
    server.failing = httpError(401, { error: 'not signed in' })

    await useStore.getState().pullState()

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(useStore.getState().user).toEqual({ id: uid })
    expect(useStore.getState().sync.status).toBe('auth')
  })

  it('a push that cannot reach the server keeps the change owed, and the next one sends it', async () => {
    const server = recordServer(api, { ...clone(DEF), restSec: 60 })
    await inStep(server)
    useStore.getState().update(s => { s.restSec = 90 }, false)
    server.failing = new TypeError('Failed to fetch')

    await useStore.getState().pushState()
    expect(useStore.getState().sync.status).toBe('offline')
    expect(useStore.getState().unsyncedChanges()).toMatchObject({ owed: true, count: 1 })

    server.failing = null
    await useStore.getState().pushState()
    expect(server.doc().restSec).toBe(90)
    expect(useStore.getState().sync.status).toBe('ok')
  })

  it('a push asked for during a push runs once after it, and the caller waits for it', async () => {
    const server = recordServer(api, { ...clone(DEF), restSec: 60 })
    await inStep(server)
    useStore.getState().update(s => { s.restSec = 61 }, false)
    const first = useStore.getState().pushState()
    useStore.getState().update(s => { s.restSec = 62 }, false)
    const second = useStore.getState().pushState()
    await Promise.all([first, second])

    expect(server.doc().restSec).toBe(62)
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })
})

describe('ordering', () => {
  it('a change made before boot is through does not push until it is', async () => {
    vi.useFakeTimers()
    const server = recordServer(api)
    useStore.setState({ S: clone(DEF), user: { id: uid }, ready: false })

    useStore.getState().update(s => { s.restSec = 30 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(server.posts).toHaveLength(0)

    useStore.setState({ ready: true })   // what boot does last, on every path
    useStore.getState().update(s => { s.restSec = 45 })
    await vi.advanceTimersByTimeAsync(2000)
    expect(server.doc().restSec).toBe(45)
  })

  it('a pull sends a push still waiting in the debounce first', async () => {
    vi.useFakeTimers()
    const server = recordServer(api, { ...clone(DEF), routines: [routine('r')] })
    await inStep(server)
    api.mockClear()

    useStore.getState().update(s => { s.restSec = 30 })   // arms the 1.5 s push
    const pull = useStore.getState().pullState()
    await vi.advanceTimersByTimeAsync(10)
    await pull

    expect(api.mock.calls[0][1]?.method).toBe('POST')
    expect(server.doc().restSec).toBe(30)
  })

  it('coming back to the tab pulls, not twice within 15 s, and going online always does', async () => {
    vi.useFakeTimers()
    const server = recordServer(api, { ...clone(DEF), routines: [routine('r')] })
    await inStep(server)
    const pulls = () => server.calls.length
    const visible = () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }

    await vi.advanceTimersByTimeAsync(16000)   // clear of any pull an earlier test made
    const n = pulls()
    visible()
    await vi.advanceTimersByTimeAsync(10)
    expect(pulls()).toBe(n + 1)

    window.dispatchEvent(new Event('focus'))
    visible()
    await vi.advanceTimersByTimeAsync(10)
    expect(pulls()).toBe(n + 1)

    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(10)
    expect(pulls()).toBe(n + 2)

    useStore.setState({ user: null })
    await vi.advanceTimersByTimeAsync(16000)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(10)
    expect(pulls()).toBe(n + 2)
  })
})

/* A workout edited after it was logged (lib/session-edit.ts) is an ordinary change of its record. */
describe('an edited workout between devices', () => {
  const lift = w => ({ id: 'sq', target: { mode: 'reps' }, sets: [{ w, r: 5, done: true }] })
  const logged = (w = 40) => ({ ...workout('w1'), end: 2, entries: [lift(w)], prs: [] })
  const weightOf = S => S.workouts.find(x => x.id === 'w1')?.entries[0]?.sets[0]?.w
  const edit = w => {
    useStore.getState().update(s => { editCompletedSession(s, 'w1') })
    useStore.getState().update(s => { s.active.entries[0].sets[0].w = w })
    return useStore.getState().saveHistoryEdit()
  }

  it('an edit saved offline reaches the server with the next push, over a server that moved meanwhile', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [logged()] })
    await inStep(server)
    server.failing = new TypeError('Failed to fetch')
    edit(60)
    await useStore.getState().pushState()
    server.failing = null
    server.write({ ...server.doc(), workouts: [...server.doc().workouts, workout('w2', '2026-09-02')] })

    await useStore.getState().pullState()

    expect(weightOf(server.doc())).toBe(60)
    expect(ids(server.doc().workouts).sort()).toEqual(['w1', 'w2'])
  })

  it('the later edit of the same workout wins on both devices', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const server = recordServer(api, { ...clone(DEF), workouts: [logged()] })
    await inStep(server)
    edit(60)                                                         // here, at 10 s, not sent yet
    server.write({ ...server.doc(), workouts: [logged(80)] }, 20000)  // the other device, later

    await useStore.getState().pushState()

    expect(weightOf(server.doc())).toBe(80)
    expect(weightOf(useStore.getState().S)).toBe(80)
  })
})

describe('removals across devices', () => {
  it('a workout deleted on the other device stays deleted when this one comes back with a change', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('W'), workout('keep')] })
    await inStep(server)
    server.write({ ...server.doc(), workouts: [workout('keep')] })
    useStore.getState().update(s => { s.restSec = 45 }, false)

    await useStore.getState().pullState()

    expect(ids(server.doc().workouts)).toEqual(['keep'])
    expect(ids(useStore.getState().S.workouts)).toEqual(['keep'])
    expect(server.doc().restSec).toBe(45)
  })

  it('a workout deleted here is deleted on the server', async () => {
    const server = recordServer(api, { ...clone(DEF), workouts: [workout('W'), workout('keep')] })
    await inStep(server)
    useStore.getState().update(s => { s.workouts = s.workouts.filter(w => w.id !== 'W') }, false)

    await useStore.getState().pushState()

    expect(ids(server.doc().workouts)).toEqual(['keep'])
    expect(server.sent()).toEqual([expect.objectContaining({ kind: 'workout', id: 'W', deleted: true })])
  })

  it('a day of the plan set here and a weigh-in logged there both stay', async () => {
    const server = recordServer(api, { ...clone(DEF) })
    await inStep(server)
    useStore.getState().update(s => { s.week = { ...s.week, 3: ['upperB'] } }, false)
    server.write({ ...server.doc(), bodyweight: [{ d: '2026-09-05', w: 80, t: 50000 }] })

    await useStore.getState().pullState()

    expect(server.doc().week).toEqual({ ...clone(DEF).week, 3: ['upperB'] })
    expect(server.doc().bodyweight.map(e => e.d)).toEqual(['2026-09-05'])
  })
})

describe('a rotation pass the other device\'s workout leaves complete', () => {
  it('starts its next pass, as the finish that completed it would have, and sends it', async () => {
    vi.useFakeTimers()
    const now = Date.parse('2026-09-12T10:00:00')
    vi.setSystemTime(now)
    const plan = {
      routines: [routine('a'), routine('b')],
      rotation: { id: 'rot', sequence: ['a', 'b'], label: '' },
      queue: { ids: ['a', 'b'], since: now - 5 * 86400000, startsOn: '2026-09-07', label: '', rotationId: 'rot' },
    }
    const done = (id, d) => ({ id: 'w-' + id, d, start: now - 86400000, routineIds: [id], routineId: id, name: id, entries: [] })
    const server = recordServer(api, { ...clone(DEF), ...clone(plan), workouts: [done('a', '2026-09-10')] })
    await inStep(server)
    server.write({ ...server.doc(), workouts: [done('a', '2026-09-10'), done('b', '2026-09-11')] })

    await useStore.getState().pullState()
    await vi.advanceTimersByTimeAsync(2000)

    const q = server.doc().queue
    expect(q.ids).toEqual(['a', 'b'])
    expect(q.startsOn).toBe('2026-09-12')
    expect(q.since).toBeGreaterThanOrEqual(now)
  })
})

// #586: whether a planned day is done is read from the log on every device, and no sync takes a plan away.
describe('a day planned for a routine of the loop', () => {
  const now = Date.parse('2026-09-12T10:00:00') // a Saturday
  const plan = {
    routines: [routine('a'), routine('b'), routine('c')],
    scheduleMode: 'rotation',
    rotation: { id: 'rot', sequence: ['a', 'b', 'c'], label: '' },
    queue: { ids: ['a', 'b', 'c'], since: now - 5 * 86400000, startsOn: '2026-09-07', label: '', rotationId: 'rot' },
  }
  const done = (id, rid, d) => ({ id, d, start: Date.parse(d + 'T18:00:00'), end: Date.parse(d + 'T19:00:00'), routineIds: [rid], routineId: rid, name: rid, entries: [] })
  const on = iso => [useStore.getState().S, server.doc()].map(S => effectiveRoutineIds(S, iso, iso)[0])
  let server
  const start = async (S = {}) => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    server = recordServer(api, { ...clone(DEF), ...clone(plan), ...S })
    await inStep(server)
  }
  const both = async () => {
    await useStore.getState().pullState()
    await vi.advanceTimersByTimeAsync(3000)
  }

  it.each(['that signs in afresh', 'that was away and hears of both at once'])(
    'after an assistant logged the routine keeps its plan on a device %s', async which => {
      const S = { ...clone(plan), workouts: [done('mw1', 'a', '2026-09-10')] }
      planDay(S, '2026-09-14', 'a', '2026-09-12')
      await start()
      server.write({ ...server.doc(), ...S })
      if (which === 'that signs in afresh') {
        uid += '-new'
        localStorage.clear()
        signedIn(clone(DEF))
      }
      await both()
      expect(server.doc().dayPlan).toEqual({ '2026-09-14': 'a' })
      expect(on('2026-09-14')).toEqual(['a', 'a'])
    })

  it('trained early on another device while this one plans another day: it is done, though the plan is still there', async () => {
    await start()
    useStore.getState().update(s => planDay(s, '2026-09-14', 'a'))
    await both()
    server.write({ ...server.doc(), workouts: [done('w1', 'a', '2026-09-12')] })
    useStore.getState().update(s => planDay(s, '2026-09-16', 'rest'))
    await both()
    expect(server.doc().dayPlan).toEqual({ '2026-09-14': 'a', '2026-09-16': 'rest' })
    expect(on('2026-09-14')).toEqual(['b', 'b'])
  })
})
