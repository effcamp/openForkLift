// @vitest-environment happy-dom

/* A paired phone whose server stops accepting it (Discord report, v1.3.8): a token expired or
   revoked by "sign out everywhere", a secret that did not survive a migration, a proxy in front
   refusing the Bearer header. It used to unpair itself silently on the next cold start while it
   went on showing the account; every change after that "synced" into Capacitor's own asset
   server (which answers any path, PUT included, with index.html and a 200), and Disconnect then
   wiped the week that only the phone had. Here the phone keeps its pairing, its account and its
   data, says the server refuses it, and pairing it again merges what it kept.

   Real modules: store/useStore.ts, lib/api.ts, lib/remote.ts, lib/mobile.ts. Mocked: the
   Capacitor plugins (an in-memory Directory.Data), and fetch, which plays the self-hosted server
   at BASE and Capacitor's local server for any other URL. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordServer } from './record-server.test-helper.js'
import { hashOf } from '../lib/set-aside.ts'
import { openPhone, savedIn } from '../test/utils/saved.ts'
import { fakeTrpcFetch, trpcHttpOverRest } from '../test/utils/trpc.ts'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')   // lib/mobile.ts: MOBILE = import.meta.env.VITE_MOBILE === '1'
  // `refuse`: file names whose writes fail, like a full disk.
  const refuse = new Set()
  const at = (step, path) => { if (step === 'written' && refuse.has(path.replace('.next.', '.'))) throw new Error('No space left on device') }
  return { files: new Map(), server: null, food: null, calls: [], refuse, at, rings: new Set() }
})

vi.mock('@capacitor/filesystem', async () => (await import('../test/utils/phone-files.ts')).phoneFiles(h))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async o => { for (const n of o.notifications) h.rings.delete(n.id) }, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async o => { for (const n of o.notifications) h.rings.add(n.id) } },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', async () => { const plugins = (await import('../test/utils/phone-files.ts')).pluginsWith(h); return { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: plugins } })
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

const BASE = 'https://gym.example.com'
const USER = { id: 'u1', name: 'andi', admin: true }
const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d) => ({ id, d, start: 1, entries: [] })
const routine = (id, reps) => ({ id, name: id, ex: [{ id: 'bench', sets: 2, reps }] })
const INDEX_HTML = '<!doctype html><html><head><title>ForkLift</title></head><body><div id="root"></div></body></html>'
const res = (status, body, type = 'application/json') => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: k => (k.toLowerCase() === 'content-type' ? type : null) },
  json: async () => JSON.parse(body),
  text: async () => body,
})
const json = (status, body) => res(status, JSON.stringify(body))

function installFetch() {
  h.calls = []
  const answer = async (asked, init = {}) => {
    const url = String(asked).replace(h.moved ?? BASE, BASE) // where the server is at now
    const path = url.slice(BASE.length)
    if (h.food && url.includes('/api/trpc/food.')) return h.food(url, init)
    if (url.startsWith(BASE) && path.startsWith('/api/trpc/')) return trpcHttpOverRest(path, init, (p, i) => answer(BASE + p, i))
    const method = (init.method || 'GET').toUpperCase()
    h.calls.push({ url: url, method, auth: init.headers?.Authorization || null, body: init.body ? JSON.parse(init.body) : null })
    if (url.startsWith(BASE)) return h.server(url.slice(BASE.length), method, init)
    // Capacitor's WebViewLocalServer: index.html and 200 for every extension-less path, any method.
    const last = url.split('?')[0].split('/').pop()
    return last.includes('.') ? res(404, '') : res(200, INDEX_HTML, 'text/html')
  }
  globalThis.fetch = window.fetch = vi.fn(answer)
}
const refusing = () => json(401, { error: 'not signed in' })
// The paired server: sign-in answers, and the owner's records (record-server.test-helper.js)
// behind the one sync call, starting from `doc` over the defaults. `posts` are the edits of each call that had some.
const serverDoc = doc => ({ ...clone(DEF), ...clone(doc) })
function serverWith(doc) {
  const records = vi.fn()
  const srv = recordServer(records, serverDoc(doc))
  srv.handle = async (path, method, init) => {
    if (path === '/api/me') return json(200, { user: USER })
    if (path === '/api/config') return json(200, { invite_only: false, allow_guest: true })
    if (path === '/api/login/device') return json(200, { token: 'TOKEN-NEW', user: USER })
    if (['/api/gym/exchange', '/api/gym/unit'].includes(path)) return json(200, await records(path, { method, body: init.body }))
    if (path === '/api/logout') return json(200, { ok: true })
    return json(404, { error: 'not found' })
  }
  h.server = srv.handle
  return srv
}

const save = () => savedIn(h.files)
const serverCalls = () => h.calls.filter(c => c.url.startsWith(BASE))
const localCalls = () => h.calls.filter(c => !c.url.startsWith(BASE))
// The store's timers (the 800 ms file mirror, the push debounce, a request's timeout) run on a
// fake clock, so "wait for the debounce" is a clock moved past it rather than real sleep a busy
// machine can make late. Promises still settle for real between the steps.
const sleep = ms => vi.advanceTimersByTimeAsync(ms)
// The tRPC client gathers a batch until the next tick, a timer of 0 ms: those run without the clock moving.
let ticking
const ids = xs => (xs || []).map(x => x.id)

// Server rev 5 holds w1 and the push-day routine at 10 reps; the phone is paired and in step.
const SERVER_STATE = { _ts: 1000, _rev: 5, unit: 'kg', restSec: 90, workouts: [workout('w1', '2026-09-10')], routines: [routine('push', 10)], bodyweight: [] }
// At collection, not in a hook: the cold transform of the store's imports (the 1 MB exercise
// table among them) takes seconds, and under a parallel run it went past the hook's timeout.
const { DEF } = await import('./useStore.ts')
// `synced`: it last agreed with the server (SERVER_STATE's records) and knows what it holds; an
// older version knew no records, only that it was in step.
function pairedPhone({ localStorage: withLocal = true, mirror, synced = true } = {}) {
  h.files.clear()
  localStorage.clear()
  const S = { ...clone(DEF), ...clone(SERVER_STATE) }
  delete S._rev
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: BASE, token: 'TOKEN-OLD', user: USER }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(mirror || S))
  h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: (mirror || S)._ts }))
  if (withLocal) {
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_user', JSON.stringify(USER))
    localStorage.setItem('gym_owner', USER.id)
    if (synced) knowsOf(SERVER_STATE)
  }
}
/** What an earlier version had saved in the storage of a sync that is in step with `doc`. */
function knowsOf(doc, more = {}) {
  const knew = recordServer(vi.fn(), serverDoc(doc)).inStepBefore(USER.id, BASE)
  localStorage.setItem('gym_state_wid', 'w')
  localStorage.setItem('gym_records', JSON.stringify({ ...knew, wid: 'w', ...more }))
}
// What an earlier version left on a phone after the boot 401: the account, but a pairing file
// that says local, and no marker or dirty flag (the fake pushes into index.html cleared them).
function zombiePhone(local) {
  h.files.clear()
  localStorage.clear()
  localStorage.setItem('gym_user', JSON.stringify(USER))
  localStorage.setItem('gym_owner', USER.id)
  localStorage.setItem('gym_guest', '1')
  localStorage.setItem('gym_state_v1', JSON.stringify(local))
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(local))
}

// Every test boots its own store; the ones before it must not write into its files. Their
// debounced mirror write and push are flushed the way a page being hidden flushes them, then
// they are signed out so no poll of theirs runs later.
let stores = []
// The pairing's token, from secure storage (lib/remote.ts keeps it out of the file).
const deviceToken = async () => JSON.parse(await (await import('../lib/secure-store.ts')).secureRead('forklift.deviceToken')).token

async function freshStore() {
  const useStore = await openPhone()
  stores.push(useStore)
  return useStore
}

const noRoom = h.at
beforeEach(() => { h.at = noRoom; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); ticking = setInterval(() => vi.advanceTimersByTime(0), 1); installFetch(); h.refuse.clear() })
afterEach(async () => {
  window.dispatchEvent(new Event('pagehide'))
  await sleep(20)
  for (const s of stores) s.setState({ user: null, ready: false })
  stores = []
  localStorage.clear()
  clearInterval(ticking)
  vi.useRealTimers()
})

describe('boot when the server refuses the pairing token', () => {
  it('keeps the pairing, the account and the data, and says the server refuses this phone', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    const st = useStore.getState()

    // The token moved out of the pairing file into secure storage (lib/remote.ts).
    expect(save()).toMatchObject({ pairing: { base: BASE }, user: USER })
    expect(JSON.stringify(save())).not.toContain('TOKEN-OLD')
    expect(await deviceToken()).toBe('TOKEN-OLD')
    expect(st.user).toEqual(USER)
    expect(st.isGuest()).toBe(false)
    expect(st.sync).toMatchObject({ status: 'auth', auth: true, lastError: { status: 401, code: 'auth' }, server: BASE })
  })

  it('a change made meanwhile goes to the paired server with the token, and stays owed', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.calls = []

    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    expect(localCalls()).toHaveLength(0)
    expect(serverCalls()).toEqual([expect.objectContaining({ url: BASE + '/api/gym/exchange', method: 'POST', auth: 'Bearer TOKEN-OLD' })])
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true, lastSynced: 0 })
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 1 })
  })

  it('a phone that last synced under an older version knows a change is owed, not how many', async () => {
    pairedPhone({ synced: false })
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: null })
  })

  it('the next cold start asks the server again, and heals by itself once it accepts the token', async () => {
    pairedPhone()
    h.server = refusing
    let useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    const srv = serverWith(SERVER_STATE)   // the proxy in front was fixed
    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2'])
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', auth: false, pending: false })
    expect(useStore.getState().sync.lastSynced).toBeGreaterThan(0)
  })

  it('a 200 page that is not the server\'s answer is an error, not a sign-out', async () => {
    pairedPhone()
    h.server = () => res(200, INDEX_HTML, 'text/html')
    const useStore = await freshStore()
    await useStore.getState().boot()
    const st = useStore.getState()
    expect(st.user).toEqual(USER)
    expect(save().user).toEqual(USER)
    expect(st.sync).toMatchObject({ status: 'error', lastError: { status: 200, code: 'bad-response' } })
    expect(save().pairing).toEqual({ base: BASE })
  })

  it('mid-session, a refused push and a refused pull say so instead of passing in silence', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().sync.status).toBe('ok')

    h.server = refusing
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true })
    expect(await useStore.getState().syncNow()).toMatchObject({ status: 'auth', lastError: { status: 401 } })
  })
})

describe('no room for the save any more (#453)', () => {
  /** Edits `first` with room, then without: a pull of what `there` wrote, `since`, and a restart. `later`: what is
      written elsewhere before `since`. */
  let sent
  async function restartWithoutRoom({ first, there, later, since, pullLast = false }) {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const write = mut => { const doc = srv.doc(); mut(doc); srv.write(doc, Date.now()) }
    let useStore = await freshStore()
    await useStore.getState().boot()
    h.server = (path, method, init) => (path === '/api/gym/exchange' && JSON.parse(init.body).edits.length ? refusing() : srv.handle(path, method, init))
    useStore.getState().update(first)
    write(there)
    h.refuse.add('forklift-save.json')
    if (pullLast) {
      await sleep(5)
      useStore.getState().update(since)
    }
    await useStore.getState().pullState()
    h.server = refusing
    await sleep(5)
    if (later) write(later)
    await new Promise(r => { const at = Date.now() + 5; const wait = () => (Date.now() > at ? r() : setImmediate(wait)); wait() })
    if (!pullLast) useStore.getState().update(since)
    await sleep(5)
    expect(useStore.getState().unsaved).toBe(true)
    h.refuse.clear()
    await useStore.getState().saveNow()

    useStore.setState({ user: null, ready: false })
    h.server = srv.handle
    useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts).toEqual(srv.doc().workouts)
    expect(srv.sent().filter(c => c.deleted)).toEqual([])
    sent = srv.sent().map(c => c.id)
    return srv.doc().workouts.map(x => [x.id, x.name])
  }
  const named = (i, name) => s => { s.workouts[i].name = name }
  const added = (id, d) => s => { s.workouts.push(workout(id, d)) }

  it('what was edited before and since is sent after a restart, and what another device added stays', async () => {
    expect(await restartWithoutRoom({ first: named(0, 'before'), there: added('theirs', '2026-09-11'), since: added('since', '2026-09-12') }))
      .toEqual([['w1', 'before'], ['since', undefined], ['theirs', undefined]]) // both the second one: by name
  })

  it('what was only pulled then is no edit made here: a later one from elsewhere stays', async () => {
    expect(await restartWithoutRoom({ first: s => { s.restSec = 45 }, there: named(0, 'x'), later: named(0, 'y'), since: added('since', '2026-09-12') }))
      .toEqual([['w1', 'y'], ['since', undefined]])
  })

  it('nor when the pull came last, and left the copy the stamp it had in the file already', async () => {
    expect(await restartWithoutRoom({ first: s => { s.restSec = 45 }, there: named(0, 'x'), later: named(0, 'y'), since: added('since', '2026-09-12'), pullLast: true }))
      .toEqual([['w1', 'y'], ['since', undefined]])
    expect(sent).not.toContain('w1')
  })
})

describe('a phone an earlier version already unpaired', () => {
  const week = () => ({ ...clone(SERVER_STATE), _ts: 3000, _rev: undefined, restSec: 60, routines: [routine('push', 15), routine('new-plan', 8)], workouts: [workout('w1', '2026-09-10'), workout('w-week', '2026-09-18')] })

  it('is recognised at boot: its data is owed, nothing goes to the app\'s own asset server, and it asks to be paired again', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().user).toEqual(USER)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', lastError: { status: 0, code: 'not-paired' }, server: null, pending: true })
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)

    useStore.getState().update(s => { s.restSec = 45 })
    await useStore.getState().pushState()
    await useStore.getState().syncNow()
    expect(h.calls).toHaveLength(0)                       // not a single request, anywhere
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    expect(useStore.getState().sync.status).toBe('auth')
  })

  it('pairing it again with the same account merges the week, the routine edits and the settings — no question asked', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()
    const srv = serverWith(SERVER_STATE)
    const ask = vi.fn(async () => false)

    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)

    expect(ask).not.toHaveBeenCalled()
    const S = useStore.getState().S
    expect(ids(S.workouts)).toEqual(['w1', 'w-week'])
    expect(S.routines.find(r => r.id === 'push').ex[0].reps).toBe(15)
    expect(ids(S.routines).sort()).toEqual(['new-plan', 'push'])
    expect(S.restSec).toBe(60)
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w-week'])
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', server: BASE, auth: false })
    expect(save().pairing).toEqual({ base: BASE })
    expect(await deviceToken()).toBe('TOKEN-NEW')
  })

  // What the server offers is asked in between. A slow answer to that, and the check of every half minute is through first.
  it('or one whose sign-in went on by itself meanwhile: nobody is asked about the profile that just came', async () => {
    h.files.clear()
    localStorage.clear()
    const useStore = await freshStore()
    await useStore.getState().boot()
    const srv = serverWith(SERVER_STATE)
    let offers
    h.server = async (path, ...rest) => {
      if (path === '/api/config') await new Promise(go => { offers = go })
      return srv.handle(path, ...rest)
    }
    const ask = vi.fn(async () => true)
    const signIn = useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    await vi.waitFor(() => expect(offers).toBeTypeOf('function'))
    await useStore.getState().resumeAdoption(ask)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    srv.write({ ...srv.doc(), workouts: [] })
    offers()
    await signIn
    await useStore.getState().syncNow()
    expect(ask).not.toHaveBeenCalled()
    expect(ids(useStore.getState().S.workouts)).toEqual([])
    expect(ids(srv.doc().workouts)).toEqual([])
  })

  // With a full disk a sign-in saves nothing, and the file keeps what the sign-out before it left there.
  describe('or one that signed in with a full disk (#502)', () => {
    afterEach(() => h.refuse.clear())

    // Paired and in step, signed out, and signed in again with no room for any file. Then the app is started anew.
    async function signedInWithoutRoom() {
      pairedPhone()
      const srv = serverWith(SERVER_STATE)
      const before = await freshStore()
      await before.getState().boot()
      await before.getState().disconnectServer()
      expect(ids(save().S.workouts)).toEqual([])
      h.refuse.add('forklift-save.json')
      await before.getState().connectToServer('gym.example.com', 'ABCD2345', async () => true)
      expect(ids(before.getState().S.workouts)).toEqual(['w1'])
      return srv
    }

    it('is signed out at the next start, and signing in again brings everything back', async () => {
      const srv = await signedInWithoutRoom()
      h.refuse.clear()
      const useStore = await freshStore()
      await useStore.getState().boot()
      expect(useStore.getState()).toMatchObject({ user: null, needsMobileOnboarding: true })
      expect(ids(useStore.getState().S.workouts)).toEqual([])

      await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', async () => true)
      await useStore.getState().syncNow()
      expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
      expect(ids(srv.doc().workouts)).toEqual(['w1'])
      expect(ids(srv.doc().routines)).toEqual(['push'])
    })
  })

  // Stopped in the middle of a sign-out, the phone is still paired, and its next start takes the emptied copy for this
  // account's. The time on it is later than any copy that was only pulled since (#502).
  it('a paired phone does not take back the emptied copy of a sign-out that was cut short', async () => {
    pairedPhone({ mirror: { ...clone(DEF), _ts: 9000 } })
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().syncNow()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
  })

  // A sign-in names the account before it asks what becomes of the copy that was here.
  it('nor the copy of a guest whose answer at the sign-in could not be saved: it is asked again, and nothing syncs before', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const before = await freshStore()
    await before.getState().boot()
    await before.getState().disconnectServer()
    before.getState().update(s => { s.workouts.push(workout('g1', '2026-09-21')) })
    const ask = vi.fn(async () => {
      expect(await before.getState().saveNow()).toBe(true)
      h.refuse.add('forklift-save.json')
      return false
    })
    await before.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    expect(ask).toHaveBeenCalled()
    expect(ids(save().S.workouts)).toEqual(['g1'])
    h.refuse.clear()

    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().syncNow()
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
    const again = vi.fn(() => false)
    await useStore.getState().resumeAdoption(again)
    expect(again).toHaveBeenCalled()
    await useStore.getState().syncNow()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
    expect(ids(srv.doc().routines)).toEqual(['push'])
  })

  it('nor the emptied copy on a phone that lost its pairing and who was signed in', async () => {
    pairedPhone({ mirror: { ...clone(DEF), _ts: 9000 } })
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'unpaired' }))
    localStorage.removeItem('gym_user')
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', async () => true)
    await useStore.getState().syncNow()
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
  })

  it('takes back the first workout of a new account, still running, when storage was emptied', async () => {
    const active = { id: 'run', d: '2026-09-21', start: 4000, cur: 0, entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }] }] }
    pairedPhone({ localStorage: false, mirror: { ...clone(DEF), _ts: 9000, active } })
    serverWith({ unit: 'kg' })
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.active?.entries[0].sets).toHaveLength(1)
  })

  it('takes the file when that is the later copy of this account', async () => {
    zombiePhone(week())
    const later = { ...week(), _ts: 4000, workouts: [...week().workouts, workout('w-late', '2026-09-19')] }
    h.files.set('DATA/opengym-state.json', JSON.stringify(later))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: 4000 }))
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-week', 'w-late'])
  })

  it('Disconnect does not wipe the week the server never saw', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()

    const r = await useStore.getState().disconnectServer()

    expect(r).toMatchObject({ owed: true })
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-week'])
    expect(ids(save().S.workouts)).toEqual(['w1', 'w-week'])
    expect(useStore.getState().user).toEqual(USER)
    expect(h.calls).toHaveLength(0)
  })
})

describe('Disconnect anyway keeps the owed changes for the next pairing', () => {
  it('keeps them in the save, wipes the phone, and merges them back when paired to the same server and account', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    expect(await useStore.getState().disconnectServer()).toEqual({ owed: true, count: 1 })
    const r = await useStore.getState().disconnectServer({ force: true })
    expect(r).toEqual({ owed: true, count: 1, stashed: true })
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(save().pairing).toBeNull()
    expect(useStore.getState().sync).toMatchObject({ status: 'local', server: null })
    const stash = save().stashes
    expect(Object.keys(stash)).toEqual([BASE + '|u1'])
    expect(ids(stash[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])

    const srv = serverWith(SERVER_STATE)
    srv.write({ ...srv.doc(), workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-16')] })
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))

    expect(ids(srv.doc().workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(ids(useStore.getState().S.workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(save().stashes).toEqual({})
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
    // Paired from Settings, not from the first-launch screen: no permission steps.
    expect(useStore.getState().permSteps).toBe(false)
  })

  it('keeps the whole copy when the server refuses the phone, though nothing is owed: put back to before the pairing, it may have lost it', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()

    expect(await useStore.getState().disconnectServer()).toEqual({ owed: false })
    expect(useStore.getState().S.workouts).toEqual([])
    expect(ids(save().stashes[BASE + '|u1'].state.workouts)).toEqual(['w1'])

    const srv = serverWith({ ...SERVER_STATE, workouts: [] })
    srv.putBack({ ...srv.backup(), starts: [] })
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
    expect(save().stashes).toEqual({})
  })

  it('its reminders stop with it', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.checkinReminder = { on: true, time: '08:00', tz: s.tz, items: { weight: { every: 7 } } } })
    await sleep(900)
    await vi.waitFor(() => expect(h.rings.size).toBeGreaterThan(0))
    await useStore.getState().pushState()
    expect(await useStore.getState().disconnectServer()).toEqual({ owed: false })
    await sleep(20)
    await vi.waitFor(() => expect(h.rings.size).toBe(0))
  })

  it('what is ticked while the server is asked to sign out is not called saved, and is kept', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active = { id: 'now', start: 1, entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: false }] }] } })
    await useStore.getState().pushState()
    let answer
    const asked = new Promise(resolve => {
      h.server = (path, ...more) => (path === '/api/logout' ? new Promise(r => { answer = () => r(json(200, { ok: true })); resolve() }) : srv.handle(path, ...more))
    })
    const left = useStore.getState().disconnectServer({ force: true })
    await asked
    useStore.getState().update(s => { s.active.entries[0].sets[1].done = true })
    expect(await useStore.getState().saveNow()).toBe(false)
    answer()
    await left
    expect(await useStore.getState().saveNow()).toBe(true)
    expect(save().stashes[BASE + '|u1'].state.active.entries[0].sets.map(s => s.done)).toEqual([true, true])
    expect(useStore.getState().S.active).toBeNull()
  })

  it('keeps nothing of it when the server says it has it all', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(await useStore.getState().disconnectServer()).toEqual({ owed: false })
    expect(save().stashes).toEqual({})
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
  })

  it('killed straight after, the next start is local and empty: the account\'s copy is in the stash, not back on the screen', async () => {
    pairedPhone()
    h.server = refusing
    let useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    await sleep(900)
    expect(await useStore.getState().disconnectServer({ force: true })).toMatchObject({ stashed: true })

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(ids(save().stashes[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
  })

  it('a stash for another account stays where it is', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().disconnectServer({ force: true })

    const srv = serverWith(SERVER_STATE)
    h.server = (path, method, init) => (path === '/api/login/device' ? json(200, { token: 'T2', user: { id: 'u2', name: 'bea' } }) : srv.handle(path, method, init))
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(Object.keys(save().stashes)).toEqual([BASE + '|u1'])
  })
})

describe('a paired phone with no room for its files (#502)', () => {
  let useStore
  const offlineWith = async (...added) => {
    pairedPhone()
    h.server = refusing
    useStore = await freshStore()
    await useStore.getState().boot()
    for (const id of added) useStore.getState().update(s => { s.workouts.push(workout(id, '2026-09-15')) })
    await sleep(900)
  }

  it('the last save that was written still counts, and what it held unsent goes out', async () => {
    await offlineWith('w2')
    h.refuse.add('forklift-save.json')
    useStore.getState().update(s => { s.workouts.push(workout('w3', '2026-09-16')) })
    await sleep(5)
    expect(useStore.getState().unsaved).toBe(true)

    const srv = serverWith(SERVER_STATE)
    useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2'])
  })

  // Every step of a save of w3, on top of a file that holds w2 unsent: what fails there, or the app killed there.
  const steps = ['write', 'written', 'move']
  const isAt = step => (s, path) => s === step && path.replace('.next.', '.') === 'forklift-save.json'
  const startedAgain = async () => {
    const srv = serverWith(SERVER_STATE)
    useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().pushState()
    return ids(srv.doc().workouts)
  }

  it.each(steps)('a save failing at %s: what was in the file unsent goes out', async step => {
    await offlineWith('w2')
    const at = isAt(step)
    h.at = (s, path) => { if (at(s, path)) throw new Error('No space left on device') }
    useStore.getState().update(s => { s.workouts.push(workout('w3', '2026-09-16')) })
    await sleep(900)
    expect(useStore.getState().unsaved).toBe(true)
    h.at = null
    expect(await startedAgain()).toEqual(['w1', 'w2'])
  })

  it.each(steps)('killed at the %s of a save: the same', async step => {
    await offlineWith('w2')
    const at = isAt(step)
    let reached = false
    const stop = (s, path) => {
      if (!at(s, path)) return undefined
      reached = true
      return new Promise(() => {})
    }
    Object.assign(h, { at: stop })
    useStore.getState().update(s => { s.workouts.push(workout('w3', '2026-09-16')) })
    await sleep(900)
    expect(reached).toBe(true)
    h.at = null
    expect(await startedAgain()).toEqual(['w1', 'w2'])
  })

  it('signed out, the account\'s copy is not back on the next start', async () => {
    await offlineWith('w2')
    expect(await useStore.getState().disconnectServer({ force: true })).toMatchObject({ stashed: true })

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(ids(save().stashes[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
  })

  it('nothing is wiped when what is unsent can be kept nowhere', async () => {
    await offlineWith('w2')
    h.refuse.add('forklift-save.json')
    const r = await useStore.getState().disconnectServer({ force: true })
    expect(r).toMatchObject({ owed: true, stashed: false })
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
    expect(useStore.getState().user).toEqual(USER)
    h.refuse.clear()
    expect(await startedAgain()).toEqual(['w1', 'w2'])
  })

  it('with nothing unsent and nothing to keep, a full disk does not stop a sign-out', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    useStore = await freshStore()
    await useStore.getState().boot()
    // Room for an empty copy, once the one that is there has gone.
    const before = h.files.get('DATA/forklift-save.json')
    h.at = (step, path) => {
      if (step === 'written' && path.startsWith('forklift-save') && h.files.get('DATA/forklift-save.json') === before) throw new Error('No space left on device')
    }
    expect(await useStore.getState().disconnectServer()).toEqual({ owed: false })
    expect(save()).toMatchObject({ user: null, pairing: null, owner: '' })
    expect(save().S.workouts).toEqual([])
  })

  it('a kept copy that could not be removed from the file is not said to be gone', async () => {
    await offlineWith()
    const kept = uid => ({ server: BASE, uid, name: uid, at: 1, state: clone(DEF) })
    useStore = await openPhone(h.files, { stashes: { [BASE + '|a']: kept('a'), [BASE + '|b']: kept('b') } })
    stores.push(useStore)
    h.refuse.add('forklift-save.json')
    expect(await useStore.getState().dropKept(BASE, 'a')).toBe(false)
    h.refuse.clear()
    expect(await useStore.getState().dropKept(BASE, 'a')).toBe(true)
    expect((await useStore.getState().keptChanges()).map(k => k.uid)).toEqual(['b'])
  })

  it('is kept beside what an older sign-out kept for the same account', async () => {
    await offlineWith('w2')
    const old = { server: BASE, uid: 'u1', name: 'andi', at: 1, state: { ...clone(DEF), workouts: [workout('old', '2026-09-01')] } }
    useStore = await openPhone(h.files, { stashes: { [BASE + '|u1']: old } })
    stores.push(useStore)
    await useStore.getState().boot()
    expect(await useStore.getState().disconnectServer({ force: true })).toMatchObject({ stashed: true })
    const { keptChanges, keptState } = useStore.getState()
    const kept = await keptChanges()
    expect(kept.map(k => [k.server, k.uid])).toEqual([[BASE, 'u1'], [BASE, 'u1']])
    const all = await Promise.all(kept.map(async k => ids((await keptState(k.server, k.uid, k.at)).workouts)))
    expect(all).toEqual([['old'], ['w1', 'w2']])
  })
})

describe('another account paired on a phone that still owes the first', () => {
  it('keeps the first account\'s changes aside under its own server, and gives them back when it pairs again', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    const srv = serverWith(SERVER_STATE)
    const OTHER = 'https://other.example.com'
    const bea = { id: 'u2', name: 'bea' }
    h.server = (path, method, init) => (path === '/api/login/device' ? json(200, { token: 'T2', user: bea }) : srv.handle(path, method, init))
    const prevFetch = globalThis.fetch
    const answer = async (url, init = {}) => {
      if (!String(url).startsWith(OTHER)) return prevFetch(url, init)
      const path = String(url).slice(OTHER.length)
      if (path.startsWith('/api/trpc/')) return trpcHttpOverRest(path, init, (p, i) => answer(OTHER + p, i))
      h.calls.push({ url: String(url), method: (init.method || 'GET').toUpperCase(), auth: init.headers?.Authorization || null })
      return h.server(path, (init.method || 'GET').toUpperCase(), init)
    }
    globalThis.fetch = window.fetch = vi.fn(answer)
    await useStore.getState().connectToServer('other.example.com', 'ABCD2345', vi.fn(async () => false))

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])          // bea's copy is her server's
    expect(ids(srv.doc().workouts)).toEqual(['w1'])                        // and nothing of andi's went there
    const stash = save().stashes
    expect(Object.keys(stash)).toEqual([BASE + '|u1'])                   // keyed by andi's server, not bea's
    expect(ids(stash[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
    expect(stash[BASE + '|u1'].name).toBe('andi')

    installFetch()
    const home = serverWith(SERVER_STATE)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
    expect(ids(home.doc().workouts)).toEqual(['w1', 'w2'])
    expect(save().stashes).toEqual({})
  })
})

describe('remote-mode boot and the durable file mirror', () => {
  it('with localStorage gone, a change only the mirror holds is merged with the server copy and pushed', async () => {
    const mirror = { ...clone(SERVER_STATE), _ts: 5000, workouts: [workout('w1', '2026-09-10'), workout('w2', '2026-09-20')] }
    delete mirror._rev
    pairedPhone({ localStorage: false, mirror })
    const srv = serverWith(SERVER_STATE)
    srv.write({ ...srv.doc(), workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-19')] })
    const useStore = await freshStore()
    await useStore.getState().boot()
    await sleep(900)

    expect(ids(useStore.getState().S.workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(ids(srv.doc().workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(ids(save().S.workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
  })

  it('moved over with only the old pairing file, and nobody said who is signed in at first: a deletion made then outlives a restart', async () => {
    h.files.clear()
    localStorage.clear()
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: BASE, token: 'TOKEN-OLD', user: USER }))
    const srv = serverWith(SERVER_STATE)
    const up = h.server
    h.server = (path, ...a) => (path === '/api/me' ? json(502, {}) : up(path, ...a))
    let useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().pullState()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    h.server = () => json(502, {})
    useStore.getState().update(s => { s.workouts = [] })
    await sleep(20)

    h.server = up
    useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(srv.doc().workouts).toEqual([])
  })

  it('an ordinary start, mirror and storage in step, pulls as before and pushes nothing', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(srv.posts).toHaveLength(0)
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', pending: false })
  })

  it('with storage behind the mirror (a save it refused), the mirror\'s change is merged with the server copy, not pushed over it', async () => {
    const mirror = { ...clone(SERVER_STATE), _ts: 5000, workouts: [workout('w1', '2026-09-10'), workout('w2', '2026-09-20')] }
    delete mirror._rev
    pairedPhone({ mirror })
    const srv = serverWith(SERVER_STATE)
    srv.write({ ...srv.doc(), workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-19')] })
    const useStore = await freshStore()
    await useStore.getState().boot()

    expect(ids(srv.doc().workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
  })
})

/* The mirror is only ever the copy of the account the phone is paired with, as it last stood.
   Whatever replaces the copy wholesale — another account paired, the server's copy adopted —
   used to reach the file only 800 ms later, and an adopted copy keeps the server's older `_ts`:
   a start in between found the file "newer", took the copy it held, and pushed it over the
   server's with a baseRev that matched. Here the app is killed straight after each of those, or
   the file cannot be written at all, and the next cold start puts nothing back. */
describe('the file mirror never brings back a copy that is not this account\'s latest', () => {
  const BEA = { id: 'u2', name: 'bea' }
  // Bea's account on the same server: her own document, and the pairing code that is hers.
  const beaServer = () => {
    const srv = serverWith({ unit: 'kg', workouts: [workout('b1', '2026-09-01')], routines: [], bodyweight: [] })
    h.server = (path, method, init) => (path === '/api/me' || path === '/api/login/device' ? json(200, { token: 'T2', user: BEA }) : srv.handle(path, method, init))
    return srv
  }
  // Andi logs a workout on the paired phone; it reaches his server and the file.
  const andiLogged = async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('a-secret', '2026-09-21')) })
    await useStore.getState().pushState()
    await sleep(900)
    expect(ids(save().S.workouts)).toEqual(['w1', 'a-secret'])
    return useStore
  }

  it('another account paired, then the app killed at once: the next start keeps her copy, and nothing of his reaches her account', async () => {
    let useStore = await andiLogged()
    const bea = beaServer()
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(ids(bea.doc().workouts)).toEqual(['b1'])
    expect(bea.posts).toHaveLength(0)
  })

  it('another account paired while the file cannot be written: his copy left in it is never taken for hers', async () => {
    let useStore = await andiLogged()
    const bea = beaServer()
    h.refuse.add('forklift-save.json')
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    await sleep(900)
    expect(ids(save().S.workouts)).toEqual(['w1', 'a-secret'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(ids(bea.doc().workouts)).toEqual(['b1'])
    expect(bea.posts).toHaveLength(0)
  })

  it('a phone that kept its own workouts out of the account does not push them in on the next start', async () => {
    h.files.clear()
    localStorage.clear()
    const local = { ...clone(DEF), _ts: Date.now(), workouts: [workout('mine', '2026-09-20')] }
    localStorage.setItem('gym_state_v1', JSON.stringify(local))
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(local))
    let useStore = await freshStore()
    await useStore.getState().boot()
    const srv = serverWith(SERVER_STATE)
    const ask = vi.fn(async () => false)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    expect(ask).toHaveBeenCalled()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(ids(srv.doc().workouts)).toEqual(['w1'])
    expect(srv.posts).toHaveLength(0)
  })

  // The phone's clock runs ahead: its copy says 3000, while the newer revision the server holds
  // was written by a device whose clock says 2000. The pull adopts that revision as it is.
  const clockAhead = () => {
    const mine = { ...clone(DEF), ...clone(SERVER_STATE), _ts: 3000 }
    delete mine._rev
    pairedPhone({ mirror: mine })
    localStorage.setItem('gym_state_v1', JSON.stringify(mine))
    const srv = serverWith(SERVER_STATE)
    srv.write({ ...srv.doc(), workouts: [...SERVER_STATE.workouts, workout('w-other', '2026-09-19')] }, 2000)
    return srv
  }

  it('a copy adopted from the server with an older clock stays adopted after a kill straight after', async () => {
    const srv = clockAhead()
    let useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w-other'])
    expect(srv.posts).toHaveLength(0)
  })

  it('with the file not writable at all, the copy before the adopt is merged at most — never pushed over the other device\'s work', async () => {
    const srv = clockAhead()
    h.refuse.add('forklift-save.json')
    let useStore = await freshStore()
    await useStore.getState().boot()

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w-other'])
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])
  })
})

/* The file as the version before #487 wrote it: a check-in's soreness and stress, where 5 was bad. */
describe('a check-in from before in the phone\'s file', () => {
  const day = { sleep: 2, sore: 4, stress: 1, _ts: 1 }
  const now = { sleep: 2, fresh: 2, calm: 5, _ts: 1 }
  const file = { ...clone(DEF), ...SERVER_STATE, _ts: 3000, dayForm: { '2026-09-10': day, '2026-09-11': { energy: 1, stress: 5, _ts: 2 } } }
  const want = { '2026-09-10': now, '2026-09-11': { energy: 1, calm: 1, _ts: 2 } }

  it.each([['with', true], ['without', false]])('is turned round as it is taken, %s what the sync knew beside it: only the unsent day is written there', async (_, beside) => {
    pairedPhone({ mirror: file, localStorage: beside })
    // The server has migrated the first day; the second was never sent.
    const srv = serverWith({ ...SERVER_STATE, dayForm: { '2026-09-10': now } })
    if (beside) {
      const records = JSON.parse(localStorage.getItem('gym_records'))
      const known = records.known
      known['day_form:2026-09-10'] = { v: 1, h: hashOf(day), o: null }
      const sync = { ...records, known, edits: { 'day_form:2026-09-11': { at: 2500, h: hashOf(file.dayForm['2026-09-11']) } } }
      h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: 3000, sync }))
    }
    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().pushState()
    expect(useStore.getState().S.dayForm).toEqual(want)
    expect(srv.doc().dayForm).toEqual(want)
    const sent = srv.sent().filter(c => c.kind === 'day_form')
    // Without what the sync knew, both go, over nothing that is there.
    expect(sent.map(c => [c.id, c.data, c.at])).toEqual(beside ? [['2026-09-11', want['2026-09-11'], 2500]] : Object.entries(want).map(([d, day]) => [d, day, 0]))
  })
})

describe('the device token', () => {
  it('never changes at boot: a device token does not run out, so nothing renews it', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(await deviceToken()).toBe('TOKEN-OLD')
    expect(serverCalls().every(c => c.auth === 'Bearer TOKEN-OLD')).toBe(true)
  })
})

// Reported as "Your server no longer accepts this phone" right after a start: the token had not come out of the phone's
// secure storage in time, and the requests went without it.
describe('a secure storage that is slow or fails', () => {
  // `answers`: what each read of it does, the last one from then on.
  async function phoneWith(...answers) {
    pairedPhone()
    const before = await freshStore()
    await before.getState().boot()
    await before.getState().saveNow()
    const files = [...h.files]
    before.setState({ user: null, ready: false })
    await sleep(1000)
    h.files.clear()
    for (const [k, v] of files) h.files.set(k, v)
    installFetch()
    const reads = { n: 0 }
    vi.doMock('@aparajita/capacitor-secure-storage', () => ({
      SecureStorage: { get: async k => (k === 'forklift.deviceToken' ? answers[Math.min(reads.n++, answers.length - 1)]() : null), set: async () => {}, remove: async () => {} },
    }))
    return { useStore: await freshStore(), reads }
  }
  afterEach(() => { vi.doUnmock('@aparajita/capacitor-secure-storage') })
  const never = () => new Promise(() => {})
  const busy = () => { throw new Error('keystore busy') }
  const token = () => 'TOKEN-OLD'
  const auths = () => [...new Set(serverCalls().map(c => c.auth))]

  it.each([['is slow', never], ['fails', busy]])('that %s is no refusal: nothing goes out without the token, and it is tried again', async (_name, bad) => {
    const srv = serverWith(SERVER_STATE)
    const { useStore } = await phoneWith(bad, bad, bad, bad, token)
    const booted = useStore.getState().boot()
    const food = (await import('../lib/api.ts')).api('/api/me').catch(e => e) // a screen that asks before the start is through
    await sleep(10_000)
    await booted
    expect(await food).toMatchObject({ code: 'token-unread' })
    expect(serverCalls()).toEqual([])
    expect(useStore.getState().user).toMatchObject({ id: USER.id })
    expect(useStore.getState().sync).toMatchObject({ status: 'offline', auth: false, lastError: { code: 'token-unread' } })
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await sleep(15_000)
    expect(serverCalls()).toEqual([])
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 1 })

    await useStore.getState().syncNow() // as the app does every half minute
    expect(useStore.getState().sync.status).toBe('ok')
    expect(auths()).toEqual(['Bearer TOKEN-OLD'])
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2'])
  })

  it('that has no token says that the phone has to sign in again', async () => {
    serverWith(SERVER_STATE)
    const { useStore } = await phoneWith(() => null)
    await useStore.getState().boot()
    expect(serverCalls()).toEqual([])
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', server: BASE, lastError: { code: 'not-paired' } })
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
  })

  it('signing in on another server: until the account is switched over, requests still go to the old one', async () => {
    serverWith(SERVER_STATE)
    const { useStore } = await phoneWith(token)
    await useStore.getState().boot()
    const { connect } = await import('../lib/remote.ts')
    const OTHER = 'https://other.example.com'
    const { fetch } = globalThis
    let during
    globalThis.fetch = window.fetch = vi.fn(async (url, init) => {
      if (!String(url).startsWith(OTHER)) return fetch(url, init)
      during = (await import('../lib/api.ts')).remoteAuth()
      return json(200, { token: 'T2', user: { id: 'u2', name: 'bea' } })
    })
    const signedIn = connect(OTHER, 'pw')
    await signedIn
    expect(during.base).toBe(BASE)
    expect((await import('../lib/api.ts')).remoteAuth().base).toBe(OTHER)
  })
})

// lib/food-waiting.ts; the rest of it in useStore.food.test.jsx.
describe('food that waits, as the phone signs in somewhere else', () => {
  afterEach(() => { h.food = null })
  const NEW = 'https://new.example.com'
  const entry = name => ({ date: '2026-12-14', mealSlot: 'breakfast', amount: 1, unit: 'serving', custom: { name, nutrients: {} } })
  /** A phone with food for its server that did not arrive, about to sign in at NEW as `user`. */
  async function moving(user) {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const sent = []
    let up = false
    h.food = async (url, init) => {
      if (!up) throw new TypeError('Failed to fetch')
      return fakeTrpcFetch((path, input) => {
        if (path === 'food.diary.add') sent.push([new URL(url).origin, init.headers.Authorization, input.custom.name])
        return { entry: { id: 'e1', date: '2026-12-14' } }
      })(url, init).then(async a => new Response(JSON.stringify(await a.json())))
    }
    const useStore = await freshStore()
    await useStore.getState().boot()
    const { diary, flushOutbox } = await import('./useFood.ts')
    await diary.add(entry('Egg'))
    const { fetch } = globalThis
    globalThis.fetch = window.fetch = vi.fn(async (url, init) => {
      if (!String(url).startsWith(NEW) || String(url).includes('food.')) return fetch(url, init)
      if (!String(url).endsWith('/api/login/device')) return fetch(String(url).replace(NEW, BASE), init)
      // The flush runs right as the sign-in is through.
      up = true
      return { ...json(200, {}), json: async () => { void flushOutbox(); return { token: 'TOKEN-NEW', user } } }
    })
    return { useStore, sent, srv, flushOutbox }
  }

  it('as another account: none of it goes there', async () => {
    const { useStore, sent, flushOutbox } = await moving({ id: 'u2', name: 'bea' })
    await useStore.getState().connectToServer(NEW, 'pw', async () => false)
    await flushOutbox()
    await sleep(31_000)
    expect(sent.filter(([to]) => to === NEW)).toEqual([])
    expect(sent.every(([, token]) => token === 'Bearer TOKEN-OLD')).toBe(true)
  })

  it('as the same account, whose server has moved: it goes along', async () => {
    const { useStore, sent, flushOutbox } = await moving(USER)
    const { food } = h
    h.food = async (url, init) => { if (url.startsWith(BASE)) throw new TypeError('Failed to fetch'); return food(url, init) }
    await useStore.getState().connectToServer(NEW, 'pw', async () => false)
    await flushOutbox()
    await sleep(31_000)
    expect(sent).toEqual([[NEW, 'Bearer TOKEN-NEW', 'Egg']])
    expect(useStore.getState().unsyncedChanges().owed).toBe(false)
  })
})

describe('a request that never answers', () => {
  it('gives up after its timeout: the change stays owed, the phone says it is offline, and the next push goes out', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.server = () => new Promise(() => {})   // a black-holed connection: no answer, no error
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) }, false)
    const push = useStore.getState().pushState()
    await sleep(61000)
    await push
    expect(useStore.getState().sync).toMatchObject({ status: 'offline', pending: true, lastError: { status: 0, code: 'timeout' } })
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)

    h.server = srv.handle
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w2'])
    expect(useStore.getState().sync.status).toBe('ok')
  })
})

describe('the first-start permission steps (views/PermissionSteps.tsx)', () => {
  const firstLaunch = async () => {
    h.files.clear(); localStorage.clear()
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().needsMobileOnboarding).toBe(true)
    expect(useStore.getState().permSteps).toBe(false)
    return useStore
  }

  it('a phone from the old local mode, with data, still gets the connect screen and keeps its data', async () => {
    h.files.clear(); localStorage.clear()
    const local = { _ts: 900, unit: 'kg', restSec: 90, workouts: [workout('w-local', '2026-01-02')], routines: [], bodyweight: [] }
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(local))
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().needsMobileOnboarding).toBe(true)
    expect(useStore.getState().chooseLocalMode).toBeUndefined()
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w-local'])
  })

  it('are due once pairing from the first-launch screen has finished', async () => {
    const useStore = await firstLaunch()
    serverWith(SERVER_STATE)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(useStore.getState().needsMobileOnboarding).toBe(false)
    expect(useStore.getState().permSteps).toBe(true)
  })
})

// The app is on screen before the phone's files are read, its pairing among them, and can be used.
describe('an edit made before the start has read which server this phone is paired with', () => {
  const settled = async useStore => { for (let i = 0; i < 3; i++) await useStore.getState().pullState() }
  const offline = () => { throw new TypeError('Failed to fetch') }

  it('is kept, with every change that was waiting', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    h.server = offline
    let useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(S => { S.workouts[0].note = 'corrected'; S.routines = [] })
    await useStore.getState().pushState()
    useStore.setState({ user: null, ready: false })
    await sleep(1000)

    useStore = await freshStore()
    const boot = useStore.getState().boot()
    useStore.getState().update(S => { S.restSec = 45 })
    await boot
    h.server = srv.handle
    await settled(useStore)
    for (const S of [useStore.getState().S, srv.doc()])
      expect([S.workouts[0].note, S.routines, S.restSec]).toEqual(['corrected', [], 45])
  })

  it('is kept when nothing was waiting', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    const boot = useStore.getState().boot()
    useStore.getState().update(S => { S.restSec = 45 })
    await boot
    await settled(useStore)
    expect([useStore.getState().S.restSec, srv.doc().restSec]).toEqual([45, 45])
  })

  it('leaves what the sync knows for when a lost pairing is made again', async () => {
    pairedPhone()
    h.files.delete('DATA/opengym-remote.json')
    const useStore = await freshStore()
    await useStore.getState().boot()
    const known = () => { const { server, cursor, confirmed } = save().sync; return { server, cursor, confirmed } }
    const before = known()
    useStore.getState().unsyncedChanges() // as the screens ask
    useStore.getState().update(S => { S.restSec = 45 })
    await useStore.getState().saveNow()
    expect(known()).toEqual(before)
    expect(Object.keys(save().sync.pending)).toEqual(['setting:restSec'])
    expect(before.server).toBe(BASE)
  })
})

it('a later edit that an earlier version had only in the phone\'s file still counts as made after the one that waits', async () => {
  const at = Date.now() - 10_000
  const here = more => ({ ...serverDoc(SERVER_STATE), _rev: undefined, ...more })
  pairedPhone({ mirror: here({ _ts: at + 2000, restSec: 75 }) })
  localStorage.setItem('gym_state_v1', JSON.stringify(here({ _ts: at, restSec: 45 })))
  knowsOf(SERVER_STATE, { edits: { 'setting:restSec': { at, h: hashOf(45) } } })
  const srv = serverWith(SERVER_STATE)
  srv.write({ ...srv.doc(), restSec: 60 }, at + 1000)
  const useStore = await freshStore()
  await useStore.getState().boot()
  for (let i = 0; i < 3; i++) await useStore.getState().pullState()
  expect([useStore.getState().S.restSec, srv.doc().restSec]).toEqual([75, 75])
})

// #452: what is broken in the file says nothing of the record on the server. A good copy here stands in for it.
describe('a file newer than storage with a broken record in it', { timeout: 30000 }, () => {
  const w = (id, d, more = {}) => ({ ...workout(id, d), entries: [{ id: 'bench', sets: [{ w: 60, r: 8, done: true }] }], ...more })
  const THREE = { ...SERVER_STATE, compoundRestSec: 200, workouts: [w('w1', '2026-09-10'), w('w2', '2026-09-11'), w('w3', '2026-09-12')], bodyweight: [{ d: '2026-09-10', w: 80 }] }
  /** The phone in step with THREE but for what `here` changed (`edits`: when), and its file as `change` leaves it, saved
   later. `elsewhere`: what another device wrote meanwhile. */
  async function startWith(change, { here = () => {}, edits = () => ({}), elsewhere = () => {}, storage = true } = {}) {
    const srv = serverWith(THREE)
    const S = { ...serverDoc(THREE), _ts: 1000 }
    delete S._rev
    const file = clone(S)
    change(file)
    file._ts = Date.now() - 60_000
    pairedPhone({ mirror: file, localStorage: storage })
    if (storage) {
      here(S)
      localStorage.setItem('gym_state_v1', JSON.stringify(S))
      knowsOf(THREE, { edits: edits(S) })
    }
    elsewhere(srv)
    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: false, count: 0 })
    expect(useStore.getState().S.workouts).toEqual(srv.doc().workouts)
    await useStore.getState().saveNow() // nothing of it is written later, into the files of the next one
    return { srv, S: useStore.getState().S, aside: useStore.getState().setAsideList().pieces.map(p => p.from + ' ' + p.key) }
  }
  const deletions = srv => srv.sent().filter(c => c.deleted).map(c => c.kind + ':' + c.id)

  it('is not deleted on the server, and its original is kept', async () => {
    const { srv, S, aside } = await startWith(f => { f.workouts[1] = { id: 'w2', entries: 'x' }; f.compoundRestSec = {}; f.restSec = 45 })
    expect(srv.sent().map(c => c.kind + ':' + c.id)).toEqual(['setting:restSec'])
    expect(S.workouts).toEqual(THREE.workouts)
    expect([S.restSec, S.compoundRestSec]).toEqual([45, 200])
    expect(aside).toHaveLength(2)
    expect(aside).toEqual(expect.arrayContaining(['file setting:compoundRestSec', 'file workout:w2']))
  })

  it('comes back from the server when storage has no copy of it', async () => {
    const { srv, S } = await startWith(f => { f.workouts[1] = { id: 'w2' } }, { here: s => { s.workouts.splice(1, 1) } })
    expect(srv.sent()).toEqual([])
    expect(S.workouts).toEqual(THREE.workouts)
  })

  it('comes back from the server when storage was evicted', async () => {
    const { srv, S } = await startWith(f => { f.workouts[1] = { id: 'w2' } }, { storage: false })
    expect(deletions(srv)).toEqual([])
    expect(S.workouts).toEqual(THREE.workouts)
  })

  it('that lost a set does not write what is left over the good one', async () => {
    const { srv, S } = await startWith(f => { f.workouts[1].entries[0].sets = [null] })
    expect(srv.sent()).toEqual([])
    expect(S.workouts).toEqual(THREE.workouts)
  })

  it('keeps the edit of it that storage holds unsent, and a workout never sent', async () => {
    const { srv } = await startWith(
      f => { f.workouts[1] = { id: 'w2' }; f.workouts.push({ id: 'w4' }) },
      { here: s => { s.workouts[1].note = 'mine'; s.workouts.push(w('w4', '2026-09-13')) } }
    )
    expect(srv.doc().workouts.map(x => [x.id, x.note])).toEqual([['w1', undefined], ['w2', 'mine'], ['w3', undefined], ['w4', undefined]])
  })

  it('still sends an edit of a record that was only mended, and a deletion made in it', async () => {
    const { srv } = await startWith(f => { f.workouts[1] = { ...f.workouts[1], name: 'Heavy', bw: '80' }; f.workouts.pop(); f.bodyweight[0].w = '80' })
    expect(srv.sent().map(c => [c.id, !!c.deleted])).toEqual([['w2', false], ['w3', true]])
    expect(srv.doc().workouts[1]).toMatchObject({ name: 'Heavy', bw: 80 })
  })

  it('a row with no name left, or a whole list, deletes nothing either', async () => {
    for (const change of [f => { f.workouts[1] = null }, f => { f.workouts = 'x' }]) {
      const { srv, S } = await startWith(change)
      expect(srv.sent()).toEqual([])
      expect(S.workouts).toEqual(THREE.workouts)
    }
  })

  it('that nothing here knows of yet goes up as what is left of it, but never over the good one', async () => {
    const w4 = w('w4', '2026-09-13')
    const change = f => { f.workouts.push({ ...w4, entries: [{ id: 'bench', sets: [null, w4.entries[0].sets[0]] }] }) }
    expect((await startWith(change)).srv.doc().workouts[3]).toEqual(w4)
    const whole = { ...w4, entries: [{ id: 'bench', sets: [w4.entries[0].sets[0], w4.entries[0].sets[0]] }] }
    const { S } = await startWith(change, { elsewhere: srv => srv.write({ ...srv.doc(), workouts: [...THREE.workouts, whole] }, Date.now() - 120_000) })
    expect(S.workouts[3]).toEqual(whole)
  })

  it('that was only mended keeps the time of the edit that waits', async () => {
    const at = Date.now() - 600_000
    const { S } = await startWith(f => { Object.assign(f.workouts[1], { note: 'mine', bw: '80' }) }, {
      here: s => { Object.assign(s.workouts[1], { note: 'mine', bw: 80 }) },
      edits: s => ({ 'workout:w2': { at, h: hashOf(s.workouts[1]) } }),
      elsewhere: srv => { const doc = srv.doc(); doc.workouts[1].note = 'later'; srv.write(doc, at + 60_000) },
    })
    expect(S.workouts[1].note).toBe('later')
  })

  it('a whole list keeps an order that was not sent yet', async () => {
    const { S } = await startWith(f => { f.workouts = 'x' }, { here: s => { s.workouts.unshift(s.workouts.pop()) } })
    expect(ids(S.workouts)).toEqual(['w3', 'w1', 'w2'])
  })

  it('takes no unsent weigh-in of the same day along', async () => {
    const day = (...ws) => ws.map(x => ({ d: '2026-09-20', w: x }))
    const { srv } = await startWith(f => { f.bodyweight = [{ d: '2026-09-20', w: 'x' }, ...day(83)] }, { here: s => { s.bodyweight = day(82, 83) } })
    expect(srv.doc().bodyweight.map(b => b.ins.map(r => r.w))).toEqual([[82, 83]])
  })

  it('the unit itself, after a switch only the file has: no number changes its meaning', async () => {
    const { convertStateUnit } = await import('@forklift/core/units')
    const { srv } = await startWith(f => { Object.assign(f, convertStateUnit(f, 'lb'), { unitSet: { at: 2000, convert: true }, unit: 'x' }) })
    expect(srv.doc().unit).toBe('lb')
    expect(srv.doc().bodyweight[0].w).toBeGreaterThan(170)
  })

  it('comes in the unit the file was switched to', async () => {
    const { convertStateUnit } = await import('@forklift/core/units')
    const { srv, S } = await startWith(f => {
      Object.assign(f, convertStateUnit(f, 'lb'), { unitSet: { at: 2000, convert: true } })
      f.workouts[1] = { id: 'w2' }
    })
    expect(deletions(srv)).toEqual([])
    expect(S.unit).toBe('lb')
    expect(S.workouts[1]).toEqual({ ...S.workouts[0], id: 'w2', d: '2026-09-11' })
  })
})

it('stopped right after an edit lost to a later one: what it was is in the file as well, the storage may not be on disk yet', async () => {
  pairedPhone()
  const srv = serverWith(SERVER_STATE)
  let useStore = await freshStore()
  await useStore.getState().boot()
  await sleep(100)
  useStore.getState().update(s => { s.workouts[0].note = 'mine' })
  const doc = srv.doc()
  doc.workouts[0].note = 'theirs'
  srv.write(doc, Date.now() + 5000)
  await useStore.getState().pushState()
  await sleep(100)
  expect(save().S.workouts[0].note).toBe('theirs')
  localStorage.removeItem('gym_set_aside')
  useStore = await freshStore()
  expect(useStore.getState().setAsideList().pieces.map(p => [p.key, p.data.note])).toEqual([['workout:w1', 'mine']])
})

describe('the server has moved to another address', () => {
  const MOVED = 'https://new.example.com'
  afterEach(() => { delete h.moved })
  const THREE = { ...SERVER_STATE, workouts: ['w1', 'w3', 'w2'].map((id, i) => workout(id, `2026-09-1${i}`)) }
  const noted = (S, id, note) => { S.workouts.find(w => w.id === id).note = note }
  const without = (S, id) => ({ ...S, workouts: S.workouts.filter(w => w.id !== id) })
  const edit = name => ({ op: 'add', key: 'k-' + name, name, body: { date: '2026-12-14', mealSlot: 'lunch', amount: 1, unit: 'serving', custom: { name, nutrients: {} } }, at: 1 })
  const count = whose => import('../lib/food-waiting.ts').then(m => m.countFood(whose))

  /** In step, then without a connection, with w3 deleted here. */
  async function cutOff() {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts = clone(THREE.workouts) })
    await useStore.getState().pushState()
    expect(ids(srv.doc().workouts)).toEqual(['w1', 'w3', 'w2']) // w2 last: no other has to move as it goes
    h.server = () => { throw new TypeError('Failed to fetch') }
    useStore.getState().update(s => { s.workouts = s.workouts.filter(w => w.id !== 'w3') })
    await useStore.getState().pushState()
    return { srv, useStore }
  }
  /** Another device corrects w1 and deletes w2, and then something else is changed here. */
  async function goneOn({ srv, useStore }) {
    await sleep(50)
    const doc = clone(srv.doc())
    noted(doc, 'w1', 'corrected')
    srv.write(without(doc, 'w2'))
    await new Promise(r => { setImmediate(r) })
    useStore.getState().update(s => { s.restSec = 45 })
  }

  it('signed in again there, what another device did meanwhile stays, and so does what was done here', async () => {
    const { srv, useStore } = await cutOff()
    await goneOn({ srv, useStore })
    Object.assign(h, { server: srv.handle, moved: MOVED })
    const ask = vi.fn(async () => true)
    await useStore.getState().connectToServer('new.example.com', 'pw', ask)
    expect(ask).not.toHaveBeenCalled()
    expect(srv.doc().workouts.map(w => [w.id, w.note])).toEqual([['w1', 'corrected']])
    expect(useStore.getState().S.workouts.map(w => [w.id, w.note])).toEqual([['w1', 'corrected']])
    expect(srv.doc().restSec).toBe(45)
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: false, count: 0 })
    expect(save().sync.server).toBe(MOVED)
  })

  it('after a disconnect it asks whether that is the same server, and then adds what was kept, food too', async () => {
    const { srv, useStore } = await cutOff()
    const { saveList } = await import('../lib/food-waiting.ts')
    saveList('outbox', [edit('Egg')])
    await goneOn({ srv, useStore })
    await useStore.getState().disconnectServer({ force: true })
    Object.assign(h, { server: srv.handle, moved: MOVED })
    await useStore.getState().connectToServer('new.example.com', 'pw', async () => true)
    // It may be another copy of that server: nothing goes there by itself.
    expect(srv.doc().restSec).toBe(90)
    const [kept, ...more] = await useStore.getState().keptChanges()
    expect([kept, more]).toEqual([expect.objectContaining({ server: BASE, uid: USER.id, food: 1, elsewhere: true }), []])

    expect(await useStore.getState().takeKept(kept.server, kept.uid)).toBe(true)
    expect(srv.doc().workouts.map(w => [w.id, w.note])).toEqual([['w1', 'corrected']])
    expect(srv.doc().restSec).toBe(45)
    expect(await useStore.getState().keptChanges()).toEqual([])
    expect([await count(BASE + '|' + USER.id), await count(MOVED + '|' + USER.id)]).toEqual([0, 1])
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 0, food: 1 }) // this server takes no food
  })
})
