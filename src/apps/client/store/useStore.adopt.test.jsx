// @vitest-environment happy-dom

/* Signed in, the server's profile is the truth: sign-in adopts it whatever the timestamps say,
   asking only about entries the device logged while signed out; the store pulls what changed
   while open and flags offline / unsynced for the banner. The server is the fake one of
   record-server.test-helper.js. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { putSave, saved } from '../test/utils/saved.ts'

const { api, toast, sheetAsk } = vi.hoisted(() => ({ api: vi.fn(), toast: vi.fn(), sheetAsk: vi.fn() }))
vi.mock('../lib/api.ts', async () => {
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))
// The question an adoption resumed by the store itself asks (resumeAdoption, checkRev, Sync now).
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: (...a) => sheetAsk(...a) }))

// A fresh store per test: what the module keeps outside the state (the sign-in hold, whose copy it
// last saw) is not reset by setState, and shuffled tests would see another test's leftovers.
let { DEF, hasData, useStore } = await import('./useStore.ts')
const { recordServer } = await import('./record-server.test-helper.js')

const clone = value => JSON.parse(JSON.stringify(value))
const routine = id => ({ id, name: id, ex: [] })
const workout = (id, d = '2026-09-01') => ({ id, d, start: 1, entries: [] })
const reads = () => api.mock.calls.filter(([p]) => p === '/api/gym/exchange').length
const signedIn = (S, extra = {}) => useStore.setState({ S, user: { id: 'user-1' }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 }, ...extra })
const netErr = () => new TypeError('Failed to fetch')
const wids = S => S.workouts.map(w => w.id)

const server = { ...clone(DEF), unit: 'lb', restSec: 60, workouts: [workout('w1')], routines: [routine('r1')], week: { 1: ['r1'] } }
// what a guest tracked after signing out: newer, one workout, its own routine and settings
const guest = { ...clone(DEF), _ts: 900, unit: 'kg', restSec: 120, workouts: [workout('w9', '2026-09-11')], routines: [routine('rg')], week: { 2: ['rg'] }, active: { id: 'running' } }

/** Another start of the app, on what is saved. */
async function reload(part = {}) {
  useStore.setState({ user: null, ready: false })
  putSave(part)
  vi.resetModules()
  ;({ DEF, hasData, useStore } = await import('./useStore.ts'))
}

let srv
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  ;({ DEF, hasData, useStore } = await import('./useStore.ts'))
  api.mockReset(); toast.mockReset(); sheetAsk.mockReset(); useStore.setState({ S: clone(DEF), user: null, ready: false })
  srv = recordServer(api, clone(server))
})
afterEach(() => { vi.useRealTimers(); localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })
// An account with nothing on the server yet.
const emptyServer = () => { api.mockReset(); srv = recordServer(api) }

describe('adoptProfile — sign-in takes the server profile', () => {
  it('adopts the server copy over newer local data when the user keeps the profile as is', async () => {
    signedIn(clone(guest))
    const ask = vi.fn(async () => false)
    const r = await useStore.getState().adoptProfile(ask)
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, bodyweight: 0, customEx: 0 }))
    const S = useStore.getState().S
    expect(S.unit).toBe('lb'); expect(S.restSec).toBe(60)
    expect(wids(S)).toEqual(['w1'])
    expect(S.routines.map(x => x.id)).toEqual(['r1'])
    expect(S.active).toMatchObject({ id: 'running' })   // the in-progress session stays with the device
    expect(srv.posts).toHaveLength(0)
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    expect(r).toEqual({ adopted: true, added: false })
  })

  it('adds the device\'s entries to the profile when asked to, keeping the profile\'s settings and plan', async () => {
    signedIn(clone(guest))
    await useStore.getState().adoptProfile(async () => true)
    const S = useStore.getState().S
    // the profile's plan, with the device's day added where the profile had nothing planned
    expect(S.unit).toBe('lb'); expect(S.week).toEqual({ 1: ['r1'], 2: ['rg'] })
    expect(wids(S)).toEqual(['w1', 'w9'])
    expect(S.routines.map(x => x.id).sort()).toEqual(['r1', 'rg'])
    expect(srv.posts.length).toBeGreaterThan(0)
    expect(wids(srv.doc())).toEqual(['w1', 'w9'])
    expect(srv.doc().unit).toBe('lb')
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
  })

  it('does not ask when the device has nothing the profile lacks', async () => {
    signedIn({ ...clone(DEF), _ts: 900, unit: 'kg' })
    const ask = vi.fn(async () => true)
    await useStore.getState().adoptProfile(ask)
    expect(ask).not.toHaveBeenCalled()
    expect(useStore.getState().S.unit).toBe('lb')
    expect(srv.posts).toHaveLength(0)
  })

  it('moves the device data into a profile that has no state yet', async () => {
    emptyServer()
    signedIn(clone(guest))
    const ask = vi.fn()
    await useStore.getState().adoptProfile(ask)
    expect(ask).not.toHaveBeenCalled()
    expect(wids(srv.doc())).toEqual(['w9'])
    expect(srv.doc().unit).toBe('kg')
    expect(useStore.getState().S.unit).toBe('kg')
  })

  // A profile joined with a code from somewhere else (#95): whoever sent the code chose it, so a
  // guest's workouts are not moved into it unasked, even when it has nothing yet.
  it('alwaysAsk: asks before moving the device data into an empty profile, and moves nothing when declined', async () => {
    emptyServer()
    signedIn(clone(guest))
    const ask = vi.fn(async () => false)
    const r = await useStore.getState().adoptProfile(ask, { alwaysAsk: true })
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, bodyweight: 0, customEx: 0 }))
    expect(srv.posts).toHaveLength(0)
    const S = useStore.getState().S
    expect(S.workouts).toEqual([])
    expect(S.routines).toEqual([])
    expect(S.active).toEqual({ id: 'running' })   // the in-progress session stays with the device
    expect(r).toEqual({ adopted: true, added: false })
  })

  // QA, v1.3.9: a guest whose only data was a custom exercise (with its photo) created a profile;
  // the files went up, but the state stayed empty on the server for the next poll to find while
  // Settings said "All synced" — and the server counted the uploaded files as unreferenced.
  it('moves a copy holding only custom exercises into a profile that has no state yet', async () => {
    const onlyCustom = { ...clone(DEF), _ts: 900, customEx: [{ id: 'c1', n: 'sandbag carry', bp: 'back', custom: true, media: { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp', size: 3, width: 8, height: 6, at: 1 } }] }
    expect(hasData(onlyCustom)).toBe(true)   // what the register sheets check before pushing
    emptyServer()
    signedIn(clone(onlyCustom))
    await useStore.getState().adoptProfile(vi.fn())
    expect(srv.doc().customEx.map(c => c.id)).toEqual(['c1'])
    expect(srv.doc().customEx[0].media.hash).toBe('a'.repeat(64))
  })

  it('the first pull after a profile was created pushes a copy holding only custom exercises', async () => {
    emptyServer()
    signedIn({ ...clone(DEF), _ts: 900, customEx: [{ id: 'c1', n: 'sandbag carry', bp: 'back', custom: true }] })
    await useStore.getState().pullState()
    expect(srv.doc().customEx.map(c => c.id)).toEqual(['c1'])
  })

  it('alwaysAsk: moves the device data into an empty profile once the user says so', async () => {
    emptyServer()
    signedIn(clone(guest))
    const ask = vi.fn(async () => true)
    await useStore.getState().adoptProfile(ask, { alwaysAsk: true })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(wids(srv.doc())).toEqual(['w9'])
  })

  it('alwaysAsk: the account this copy already belongs to is not asked about its own data', async () => {
    emptyServer()
    await reload({ owner: 'user-1' })
    useStore.setState({ S: clone(guest), ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
    useStore.getState().setUser({ id: 'user-1', name: 'Ana' })
    const ask = vi.fn(async () => false)
    await useStore.getState().adoptProfile(ask, { alwaysAsk: true })
    expect(ask).not.toHaveBeenCalled()
    expect(wids(srv.doc())).toEqual(['w9'])
  })
})

describe('offline and unsynced flags', () => {
  it('a push that cannot reach the server marks offline + pending and keeps the change owed', async () => {
    srv.markInStep('user-1')
    await reload()
    signedIn({ ...clone(DEF), ...srv.doc() })
    useStore.getState().update(s => { s.workouts.push(workout('w2')) })
    srv.failing = netErr()
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ offline: true, pending: true })
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    // back online: the `online` event checks with the server first (the pull clears the offline
    // flag), then the owed push lands, the flags clear, and the user hears about it once
    srv.failing = null
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(useStore.getState().sync).toMatchObject({ offline: false, pending: false }))
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    expect(wids(srv.doc())).toEqual(['w1', 'w2'])
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Back online and synced with the server.'))
  })

  it('a push the server refused is pending but not offline', async () => {
    srv.markInStep('user-1')
    await reload()
    signedIn({ ...clone(DEF), ...srv.doc() })
    useStore.getState().update(s => { s.workouts.push(workout('w2')) })
    srv.failing = Object.assign(new Error('HTTP 500'), { status: 500, data: {} })
    await useStore.getState().pushState()
    expect(useStore.getState().sync).toMatchObject({ offline: false, pending: true })
    expect(toast).not.toHaveBeenCalled()
  })
})

describe('the check on resume', () => {
  it('pulls what changed since the last pull, and only that', async () => {
    srv.markInStep('user-1')
    await reload()
    signedIn({ ...clone(DEF), ...srv.doc() })
    const cursor = srv.cursor()
    window.dispatchEvent(new Event('online'))   // forced: no throttle
    await vi.waitFor(() => expect(srv.calls.map(c => c.since)).toEqual([cursor]))
    await new Promise(r => setTimeout(r, 10))   // that pull settled
    srv.write({ ...srv.doc(), workouts: [workout('w1'), workout('w2')] })
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(wids(useStore.getState().S)).toEqual(['w1', 'w2']))
    expect(srv.calls.map(c => c.since)).toEqual([cursor, cursor])
    expect(srv.posts).toHaveLength(0)
  })

  it('a check that cannot reach the server only flags offline', async () => {
    srv.markInStep('user-1')
    await reload()
    signedIn({ ...clone(DEF), ...srv.doc() })
    srv.failing = netErr()
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(useStore.getState().sync.offline).toBe(true))
    expect(wids(useStore.getState().S)).toEqual(['w1'])
  })
})

// QA, v1.3.9: the sign-in's question was open while a pull ran, and the device's copy — newer by
// its stamp — was pushed over the profile. The web sign-ins hold sync just the same.
describe('web sign-in: nothing syncs while the question is open', () => {
  it('no pull, push or check before the answer; Keep takes the server copy as it is then', async () => {
    signedIn(clone(guest), { user: null })
    useStore.getState().setUser({ id: 'user-1' }, { adopt: true })
    await Promise.resolve()
    expect(saved().adopt).toMatchObject({ uid: 'user-1', rejoined: false })
    let answer
    const ask = vi.fn(() => new Promise(r => { answer = r }))
    const done = useStore.getState().adoptProfile(ask)
    await vi.waitFor(() => expect(ask).toHaveBeenCalled())

    await useStore.getState().pullState()
    await useStore.getState().pushState()
    window.dispatchEvent(new Event('online'))
    await new Promise(r => setTimeout(r, 10))
    expect(reads()).toBe(1)
    expect(srv.posts).toHaveLength(0)

    // another device wrote while the question was open
    srv.write({ ...srv.doc(), workouts: [workout('w1'), workout('w-other', '2026-09-20')] })
    answer(false)
    await done
    expect(srv.posts).toHaveLength(0)
    expect(wids(useStore.getState().S)).toEqual(['w1', 'w-other'])
    expect(saved()?.adopt ?? null).toBeNull()
  })

  it('a sign-in whose adoption could not reach the server keeps sync held and asks again on the next check', async () => {
    signedIn(clone(guest), { user: null })
    useStore.getState().setUser({ id: 'user-1' }, { adopt: true })
    srv.failing = netErr()
    await expect(useStore.getState().adoptProfile(vi.fn())).rejects.toThrow()
    srv.failing = null
    await useStore.getState().pullState()
    expect(srv.posts).toHaveLength(0)
    expect(reads()).toBe(1)
    // back online: the check runs the adoption again, question and all
    const ask = vi.fn(async () => false)
    await useStore.getState().resumeAdoption(ask)
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, bodyweight: 0, customEx: 0 }))
    expect(srv.posts).toHaveLength(0)
    expect(wids(useStore.getState().S)).toEqual(['w1'])
    expect(saved()?.adopt ?? null).toBeNull()
  })
})

// Review of 771184c9: the hold could outlive the session, and it held back more than the question.
describe('the sign-in hold: never stuck, and only about what the device had', () => {
  it('a sign-in whose adoption never started (the pairing failed on the way) runs it on the next check', async () => {
    signedIn(clone(guest), { user: null })
    useStore.getState().setUser({ id: 'user-1' }, { adopt: true })
    expect(useStore.getState().sync.status).toBe('held')
    sheetAsk.mockResolvedValueOnce(false)
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(saved()?.adopt ?? null).toBeNull())
    await vi.waitFor(() => expect(useStore.getState().sync.status).not.toBe('held'))
    expect(sheetAsk).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, bodyweight: 0, customEx: 0 }))
    expect(wids(useStore.getState().S)).toEqual(['w1'])
  })

  it('a bare adoption whose question throws lets go of the hold', async () => {
    signedIn(clone(guest))
    await expect(useStore.getState().adoptProfile(() => { throw new Error('sheet gone') })).rejects.toThrow('sheet gone')
    const before = reads()
    await useStore.getState().pullState()
    expect(reads()).toBeGreaterThan(before)   // it pulled: not held
  })

  it('what was logged while held is not asked about, and "Keep profile as is" keeps it; Sync now asks the question', async () => {
    signedIn(clone(guest), { user: null })
    useStore.getState().setUser({ id: 'user-1' }, { adopt: true })
    srv.failing = netErr()
    await expect(useStore.getState().adoptProfile(vi.fn())).rejects.toThrow()
    srv.failing = null
    // held, the gym goes on: a workout logged on this device, now the account's
    useStore.getState().update(s => { s.workouts.push(workout('w-later', '2026-09-25')) })
    expect(useStore.getState().sync.status).not.toBe('ok')
    sheetAsk.mockResolvedValueOnce(false)
    await useStore.getState().syncNow()
    expect(sheetAsk).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1, bodyweight: 0, customEx: 0 }))   // w9 only
    expect(wids(useStore.getState().S)).toEqual(['w1', 'w-later'])
    await vi.waitFor(() => expect(wids(srv.doc())).toEqual(['w1', 'w-later']))
    expect(srv.doc().unit).toBe('lb')   // the profile's settings
  })
})

// QA, v1.3.9: "Back online — synced with the server" after switching accounts — the push the
// previous account could not make offline was announced by the next account's first push.
describe('the back-online toast belongs to the account that was offline', () => {
  it('is not said after another account signs in', async () => {
    srv.markInStep('user-1')
    await reload()
    signedIn({ ...clone(DEF), ...srv.doc() })
    useStore.getState().update(s => { s.restSec = 75 })
    srv.failing = netErr()
    await useStore.getState().pushState()
    expect(useStore.getState().sync.offline).toBe(true)

    srv.failing = null
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    useStore.getState().update(s => { s.workouts.push(workout('w-two')) })
    await useStore.getState().pushState()
    await new Promise(r => setTimeout(r, 10))
    expect(toast).not.toHaveBeenCalledWith('Back online and synced with the server.')
  })
})
