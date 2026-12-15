// @vitest-environment happy-dom

/* QA, v1.3.9 (Android): a phone in local mode, one workout on it, paired with an account that
   has twelve. While "Add this device's workouts?" was open, the poll pulled, took the phone's
   newer copy for the account's and pushed it: the server held one workout. "Keep profile as is"
   then adopted the copy read before the question, with its old revision, and the eleven were
   gone for good; closing the app with the question open did the same on the next start.

   Now nothing syncs between the pairing and the answer, the answer is applied to the server's
   copy as it is when the question closes, and a start with the question still open asks it again.

   Real modules: store/useStore.ts, lib/api.ts, lib/remote.ts, lib/mobile.ts. Mocked: the Capacitor
   plugins (an in-memory Directory.Data), the question sheet, and fetch, which plays the server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), server: null, calls: [], ask: null }
})

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (!h.files.has(k)) throw new Error('File does not exist')
      return { data: h.files.get(k) }
    },
    writeFile: async ({ path, directory, data }) => { h.files.set(directory + '/' + path, data); return { uri: 'file://' + path } },
  },
}))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: () => ({}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))
// The question a resumed adoption asks (useStore resumeAdoption): the sign-in's own sheet.
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: extras => h.ask(extras) }))

import { recordServer } from './record-server.test-helper.js'
import { trpcHttpOverRest } from '../test/utils/trpc.ts'

const BASE = 'https://gym.example.com'
const USER = { id: 'u1', name: 'andi' }
const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d) => ({ id, d, start: 1, end: 2, entries: [] })
const res = (status, body) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: k => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => JSON.parse(body),
  text: async () => body,
})
const json = (status, body) => res(status, JSON.stringify(body))
// The store's timers (the 800 ms file mirror, the 1.5 s push debounce) run on a fake clock, so
// "wait for the debounce" is a clock moved past it rather than seconds of real sleep, and
// a busy machine cannot make it late. Promises still settle for real between the steps.
const sleep = ms => vi.advanceTimersByTimeAsync(ms)
// The tRPC client gathers a batch until the next tick, a timer of 0 ms: those run without the clock moving.
let ticking
const ids = xs => (xs || []).map(x => x.id)
const deferred = () => { let resolve; const p = new Promise(r => { resolve = r }); return { p, resolve } }

function installFetch() {
  h.calls = []
  const answer = async (url, init = {}) => {
    const path = String(url).slice(BASE.length)
    if (String(url).startsWith(BASE) && path.startsWith('/api/trpc/')) return trpcHttpOverRest(path, init, (p, i) => answer(BASE + p, i))
    const method = (init.method || 'GET').toUpperCase()
    h.calls.push({ url: String(url), method })
    if (String(url).startsWith(BASE)) return h.server(String(url).slice(BASE.length), method, init)
    return res(404, '{}')
  }
  globalThis.fetch = window.fetch = vi.fn(answer)
}
// The server: sign-in answers, and the owner's records (record-server.test-helper.js) behind
// /api/gym/sync. `posts` are the batches of changes devices sent.
function serverWith(doc) {
  const records = vi.fn()
  const srv = recordServer(records, doc)
  h.server = async (path, method, init) => {
    if (path === '/api/me') return json(200, { user: USER })
    if (path === '/api/config') return json(200, { invite_only: false, allow_guest: true })
    if (path === '/api/login/device') return json(200, { token: 'TOKEN', user: USER })
    if (path.startsWith('/api/gym/sync')) return json(200, await records(path, { method, body: init.body }))
    return json(404, { error: 'not found' })
  }
  return srv
}

// The account: twelve workouts at rev 5. The phone: local mode, one workout of its own, newer.
const TWELVE = Array.from({ length: 12 }, (_, i) => workout('s' + i, `2026-09-${String(i + 1).padStart(2, '0')}`))
const SERVER = { _ts: 1000, _rev: 5, unit: 'kg', workouts: TWELVE, routines: [], bodyweight: [] }
// At collection, not in a hook: the cold transform of the store's imports (the 1 MB exercise
// table among them) takes seconds, and under a parallel run it went past the hook's timeout.
const { DEF } = await import('./useStore.ts')
function localPhone() {
  h.files.clear()
  localStorage.clear()
  const S = { ...clone(DEF), _ts: 5000, workouts: [workout('phone-1', '2026-09-20')] }
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(S))
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  localStorage.setItem('gym_guest', '1')
}

let stores = []
async function freshStore() {
  vi.resetModules()
  const { useStore } = await import('./useStore.ts')
  stores.push(useStore)
  return useStore
}
// Everything that used to start a sync while the question was open: the poll's check on a
// resume, a pull, a push, a change on its debounce.
async function everySyncTrigger(useStore) {
  window.dispatchEvent(new Event('focus'))
  await useStore.getState().pullState()
  await useStore.getState().pushState()
  useStore.getState().update(s => { s.restSec = 75 })
  await sleep(1700)
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); ticking = setInterval(() => vi.advanceTimersByTime(0), 1); installFetch(); h.ask = null })
afterEach(async () => {
  window.dispatchEvent(new Event('pagehide'))
  await sleep(20)
  for (const s of stores) s.setState({ user: null, ready: false })
  stores = []
  localStorage.clear()
  clearInterval(ticking)
  vi.useRealTimers()
})

describe('pairing a phone: nothing syncs while the question is open', () => {
  it('a pull, a push, the poll and a debounced change in the window write nothing, and Keep leaves all twelve', async () => {
    localPhone()
    const srv = serverWith(SERVER)
    const useStore = await freshStore()
    await useStore.getState().boot()
    const answer = deferred()
    const ask = vi.fn(() => answer.p)
    const pairing = useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    while (!ask.mock.calls.length) await sleep(5)

    await everySyncTrigger(useStore)
    expect(srv.posts).toHaveLength(0)
    expect(ids(srv.doc().workouts)).toHaveLength(12)

    answer.resolve(false)   // Keep profile as is
    await pairing
    expect(srv.posts).toHaveLength(0)
    expect(ids(srv.doc().workouts)).toHaveLength(12)
    expect(ids(useStore.getState().S.workouts)).toEqual(ids(TWELVE))
    expect(localStorage.getItem('gym_adopt')).toBeNull()
    // and sync is back: the next change goes to the server as usual
    useStore.getState().update(s => { s.workouts.push(workout('after', '2026-09-25')) })
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toHaveLength(13)
  })

  it('Keep takes the server\'s copy as it is when the question closes, not as it was when it opened', async () => {
    localPhone()
    const srv = serverWith(SERVER)
    const useStore = await freshStore()
    await useStore.getState().boot()
    const answer = deferred()
    const ask = vi.fn(() => answer.p)
    const pairing = useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    while (!ask.mock.calls.length) await sleep(5)
    // another device logs a workout meanwhile
    srv.write({ ...srv.doc(), workouts: [...srv.doc().workouts, workout('web-new', '2026-09-26')] })

    answer.resolve(false)
    await pairing
    expect(ids(useStore.getState().S.workouts)).toContain('web-new')
    expect(srv.posts).toHaveLength(0)
  })

  it('Add them merges into the server\'s current copy and sends what the phone adds', async () => {
    localPhone()
    const srv = serverWith(SERVER)
    const useStore = await freshStore()
    await useStore.getState().boot()
    const answer = deferred()
    const ask = vi.fn(() => answer.p)
    const pairing = useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    while (!ask.mock.calls.length) await sleep(5)
    srv.write({ ...srv.doc(), workouts: [...srv.doc().workouts, workout('web-new', '2026-09-26')] })

    answer.resolve(true)
    await pairing
    expect(srv.sent().map(c => c.id)).toContain('phone-1')
    expect(ids(srv.doc().workouts).sort()).toEqual([...ids(TWELVE), 'phone-1', 'web-new'].sort())
  })

  it('closed with the question open, the next start asks again and pushes nothing before the answer', async () => {
    localPhone()
    const srv = serverWith(SERVER)
    let useStore = await freshStore()
    await useStore.getState().boot()
    const first = vi.fn(() => new Promise(() => {}))   // never answered: the app is killed
    useStore.getState().connectToServer('gym.example.com', 'ABCD2345', first)
    while (!first.mock.calls.length) await sleep(5)
    await sleep(900)   // the file mirror's debounce, as on a phone that stayed open a moment
    for (const s of stores) s.setState({ user: null, ready: false })

    const answer = deferred()
    h.ask = vi.fn(() => answer.p)
    useStore = await freshStore()
    await useStore.getState().boot()
    while (!h.ask.mock.calls.length) await sleep(5)
    expect(h.ask).toHaveBeenCalledWith(expect.objectContaining({ workouts: 1 }))
    await everySyncTrigger(useStore)
    expect(srv.posts).toHaveLength(0)

    answer.resolve(false)
    while (localStorage.getItem('gym_adopt')) await sleep(5)
    await sleep(20)
    expect(srv.posts).toHaveLength(0)
    expect(ids(srv.doc().workouts)).toHaveLength(12)
    expect(ids(useStore.getState().S.workouts)).toEqual(ids(TWELVE))
  })
})
