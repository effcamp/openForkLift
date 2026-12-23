// @vitest-environment happy-dom
/* What earlier versions of the app left on a phone, opened by this one. The saves are in old-saves/, exactly as those
   releases wrote them (old-saves/make.jsx): v0.61.1 and v0.65.0 in several keys and files, v0.65.1 and v0.69.0 in the one
   save, with the old notes for the sync, v0.71.4 with weigh-ins that go by their day (store/profile/before.ts). In each: changes waiting to be sent, a batch
   that never got its answer, a workout running with two sets ticked, a sign-out that kept unsent changes, and a phone
   that was stopped while the file was written and while it was moved.
   They are opened in the simulator's world, which can stop the app at any write. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const sim = vi.hoisted(() => ({ toasts: [] }))
vi.mock('../lib/api.ts', async original => {
  const request = (...a) => sim.request(...a) // not there yet when this is made
  const { trpcOverRest } = await import('../test/utils/trpc.ts')
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) })
  return { ...(await original()), api: request, trpcFetch: trpcOverRest(request), setRemoteAuth: (_base, token) => { sim.token = token }, deviceSignIn: () => post('/api/login/device', {}), passwordLogin: async () => (await post('/api/login/password', {})).user }
})
vi.mock('@capacitor/filesystem', () => ({ Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' }, Filesystem: sim.Filesystem }))
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: sim.SecureStorage }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'denied' }), schedule: async () => {} } }))
vi.mock('@capacitor/app', () => ({ App: { addListener: async () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: name => (name === 'SaveFile' ? sim.SaveFile : {}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: text => sim.toasts.push(text), stopRest() {}, abandonWork() {} }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => true }))
vi.mock('@forklift/exercise-catalogue', async original => (sim.catalogue ??= await original().then(m => {
  const all = m.builtInCatalogue()
  return { ...m, builtInCatalogue: () => all, activeCatalogue: () => all }
})))

import { copyOf, edit, inStep, mustSignIn, openApp, signIn } from './simulator/app.js'
import { Filesystem, SaveFile, SecureStorage, createWorld, fill, installWorld, request } from './simulator/world.js'
import { inFixedIds } from './profile/fixed-ids.ts'
import { recordsIn } from '../lib/edit-list.ts'
import { saveFilePlugin } from '../test/utils/phone-files.ts'
import v61 from './old-saves/v0.61.1.json'
import v65 from './old-saves/v0.65.0.json'
import v651 from './old-saves/v0.65.1.json'
import v71 from './old-saves/v0.71.4-weigh-ins.json'
import v69 from './old-saves/v0.69.0.json'

Object.assign(sim, { request, Filesystem, SaveFile, SecureStorage })
vi.setConfig({ testTimeout: 60_000 })

let world
beforeAll(() => { world = installWorld() })
afterAll(() => world.restore())

const SAVES = { 'v0.61.1': v61, 'v0.65.0': v65, 'v0.65.1': v651, 'v0.69.0': v69, 'v0.71.4': v71 }
const RELEASES = ['v0.61.1', 'v0.65.0'] // before the one save
const OLD = /^(gym_(?!set_aside)|DATA\/opengym-)/
const oldOf = d => Object.fromEntries([...d.storage, ...d.files].filter(([key]) => OLD.test(key)))
const inFile = d => JSON.parse(d.files.get('DATA/forklift-save.json') ?? 'null')

/** A phone as a release left it, with the server it was last in touch with. `got`: whether the batch without an
    answer had reached that. `evicted`: Android threw the WebView's storage away, and left the files. */
function phone(release, state, { got = true, evicted = false } = {}) {
  world.fresh()
  sim.toasts.length = 0
  const { server, before, phones } = SAVES[release]
  const { clock, storage, files, secrets } = phones[state]
  const w = createWorld()
  w.clock = clock + 60_000
  w.server.update(got ? server : before)
  const d = w.device('phone', { phone: true })
  for (const [name, all] of Object.entries({ storage: evicted ? {} : storage, files, secrets })) for (const [k, v] of Object.entries(all)) d[name].set(k, v)
  d.session = state !== 'signedOut'
  d.link = 'down'
  return { w, d }
}
/** Starts the app on it, stopped at that write if any. The error it did not get past, if any. */
async function start(w, d, stopAt = null) {
  const p = w.boot(d)
  let error
  const at = { open: false }
  if (stopAt !== null) w.stopIn(d, stopAt)
  void w.inside(p, () => openApp(p)).catch(e => { error = e }).finally(() => { at.open = true })
  do await w.idle()
  while (!at.open && !p.dead)
  await w.pass(3000)
  return error
}
async function online(w, d) {
  d.link = 'up'
  await w.tell(d, 'online')
  for (let i = 0; i < 4; i++) { await w.pass(5000); await w.tell(d, 'visibilitychange') }
}
const says = d => d.process.app.state()
const notes = S => Object.fromEntries(S.workouts.map(x => [x.id, x.note]))
const ticks = S => S.active?.entries[0].sets.map(s => s.done)

const NOTES = { w1: 'corrected twice', w3: 'made w3', sent: 'made sent', waiting: 'made waiting' }
/** Everything that was on the phone is on the server, and nothing is gone that nobody deleted. `sets`: of the running workout. */
function expectAll(w, d, sets) {
  const S = w.server.profile()
  expect(notes(S)).toEqual(NOTES)
  expect(S).toMatchObject({ restSec: 75, exNotes: { bench: 'elbows in', row: 'slowly' }, customEx: [{ id: 'cx1', name: 'Sled push' }] })
  expect(S.routines.map(r => r.name)).toEqual(['Push', 'Pull B'])
  expect(S.bodyweight.map(b => b.w)).toEqual([80, 79.5])
  expect([...w.server.recs.values()].filter(r => r.deleted).map(r => r.id)).toEqual(['w2'])
  const here = copyOf(d.process)
  expect(notes(here)).toEqual(NOTES)
  expect(here.routines).toEqual(S.routines)
  expect(ticks(here)).toEqual(sets)
  expect(w.inside(d.process, () => inStep(d.process))).toBe(true)
}

/** Where the notes are not of the same moment as the copy: each record of it is on the server, or the server's stands and
    this one is set aside. `S`: the copy as the old version had it. */
function expectNothingLost(w, d, S) {
  const marks = { confirmed: {}, pending: {} }
  const [there, aside] = [recordsIn(w.server.profile(), marks), w.inside(d.process, () => says(d).setAsideList().pieces)]
  for (const [key, { data }] of recordsIn(inFixedIds(S), marks)) {
    if (JSON.stringify(there.get(key)?.data) === JSON.stringify(data) || key.startsWith('setting:unit')) continue
    expect(aside.map(p => [p.key, p.data])).toContainEqual([key, data])
  }
  const { workouts, routines, bodyweight } = w.server.profile()
  const here = copyOf(d.process)
  expect(here).toMatchObject({ workouts, routines, bodyweight })
  expect(w.inside(d.process, () => inStep(d.process))).toBe(true)
}
const UNDONE = /^ForkLift was updated from an old version\. Something you deleted/

describe.each(RELEASES)('a phone with %s, updated to this version', release => {
  const { phones } = SAVES[release]
  const stateIn = name => JSON.parse(phones[name].storage.gym_state_v1)

  it('without a connection: all is there, what waits still waits, and the old save goes once the new one has it', async () => {
    const { w, d } = phone(release, 'waiting')
    await start(w, d)
    expect(copyOf(d.process)).toMatchObject(stateIn('waiting'))
    expect(says(d)).toMatchObject({ user: { id: 'me' }, ready: true, unsaved: false })
    expect(w.inside(d.process, () => says(d).unsyncedChanges())).toMatchObject({ owed: true })
    expect(inFile(d)).toMatchObject({ owner: 'me', user: { id: 'me' }, pairing: { base: 'https://gym.example.com' } })
    const { edits } = JSON.parse(phones.waiting.storage.gym_records)
    expect(Object.values(inFile(d).sync.pending).map(t => t.at)).toEqual(expect.arrayContaining(Object.values(edits).map(e => e.at)))
    expect(oldOf(d)).toEqual({})

    w.inside(d.process, () => edit(d.process, S => { S.active.entries[0].sets[2].done = true }))
    await w.idle()
    w.kill(d)
    await start(w, d)
    expect(ticks(copyOf(d.process))).toEqual([true, true, true])
    await online(w, d)
    expectAll(w, d, [true, true, true])
    expect(d.secrets.get('forklift.deviceToken')).toMatch(/token/)
    expect(await w.inside(d.process, () => sim.token())).toBe('token')
    expect(sim.toasts).toEqual([])
  })

  it('all of it gets to the server, whether or not the batch had', async () => {
    for (const got of [true, false]) {
      const { w, d } = phone(release, 'waiting', { got })
      await start(w, d)
      await online(w, d)
      expectAll(w, d, [true, true, false])
      expect(oldOf(d)).toEqual({})
    }
  })

  // The app was stopped after it had written the copy, before the notes for the sync.
  it.each(['stoppedWriting', 'stoppedMoving'])('%s: nothing is lost, nothing on the server is undone, and what may be back is said', async state => {
    for (const got of [true, false]) {
      const { w, d } = phone(release, state, { got })
      const was = w.server.profile()
      await start(w, d)
      expect(copyOf(d.process)).toMatchObject(stateIn(state))
      await online(w, d)
      expectNothingLost(w, d, stateIn(state))
      expect(w.server.profile()).toMatchObject({ exNotes: was.exNotes, restSec: was.restSec })
      expect(ticks(copyOf(d.process))).toEqual([true, true, true])
      expect(sim.toasts).toContainEqual(expect.stringMatching(UNDONE))
      expect(oldOf(d)).toEqual({})
    }
  })

  it('the storage was thrown away: what only the file has gets there', async () => {
    const { w, d } = phone(release, 'waiting', { evicted: true })
    const file = JSON.parse(phones.waiting.files['DATA/opengym-state.json'])
    await start(w, d)
    expect(copyOf(d.process)).toMatchObject(file)
    expect(says(d).user).toMatchObject({ id: 'me' })
    await online(w, d)
    expectNothingLost(w, d, file)
    expect(ticks(copyOf(d.process))).toEqual([true, true, false])
    expect(oldOf(d)).toEqual({})
  })

  it('the storage had no room for what the sync knew: that is in the file then, and all of it gets there', async () => {
    const { w, d } = phone(release, 'waiting')
    const of = JSON.parse(d.files.get('DATA/opengym-state-owner.json'))
    d.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: of.owner, ts: of.ts, sync: JSON.parse(d.storage.get('gym_records')) }))
    d.storage.delete('gym_records')
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(oldOf(d)).toEqual({})
  })

  it('and it is not there either, as in a browser: nothing is lost, and what may be back is said', async () => {
    for (const got of [true, false]) {
      const { w, d } = phone(release, 'waiting', { got })
      d.storage.delete('gym_records')
      await start(w, d)
      await online(w, d)
      expectNothingLost(w, d, stateIn('waiting'))
      expect(sim.toasts).toContainEqual(expect.stringMatching(UNDONE))
    }
  })

  it('an old file that cannot be read, and nothing in the storage: its text is kept', async () => {
    const { w, d } = phone(release, 'waiting', { evicted: true })
    const text = d.files.get('DATA/opengym-state.json').slice(0, -20)
    d.files.set('DATA/opengym-state.json', text)
    await start(w, d)
    await online(w, d)
    expect([...d.storage.values()]).toContain(text)
    expect(notes(copyOf(d.process))).toEqual(notes(w.server.profile()))
  })

  it('a file that is later than the storage, or nobody\'s: it is kept beside it, to save as a backup, and that is said', async () => {
    for (const evicted of [false, true]) {
      const { w, d } = phone(release, 'waiting', { evicted })
      const file = JSON.parse(d.files.get('DATA/opengym-state.json'))
      file._ts += 5000
      file.active.entries[0].sets[2].done = true
      d.files.set('DATA/opengym-state.json', JSON.stringify(file))
      await start(w, d)
      expect(sim.toasts).toContainEqual(expect.stringMatching(/found two copies/))
      await online(w, d)
      if (!evicted) expectAll(w, d, [true, true, false])
      const kept = await w.inside(d.process, () => says(d).keptChanges())
      expect(kept).toMatchObject([{ uid: 'device-old' }])
      expect(await w.inside(d.process, () => says(d).keptState(kept[0].server, kept[0].uid, kept[0].at))).toMatchObject({ workouts: file.workouts, active: file.active })
      expect(oldOf(d)).toEqual({})
    }
  })

  it('stopped at any write of the start and the first sync, and started again: the same', async () => {
    for (const state of ['waiting', 'stoppedMoving']) {
      let at = 0
      for (; ; at++) {
        const { w, d } = phone(release, state)
        d.link = 'up'
        await start(w, d, at)
        await online(w, d)
        if (!d.process.dead) break
        await start(w, d)
        await online(w, d)
        if (state === 'waiting') expectAll(w, d, [true, true, false])
        else expectNothingLost(w, d, stateIn(state))
        expect(oldOf(d)).toEqual({})
      }
      expect(at).toBeGreaterThan(5)
    }
  })

  it('the copy kept at a sign-out is given back when the same account signs in, also stopped at any write until then', async () => {
    let at = -1
    for (; ; at++) {
      const { w, d } = phone(release, 'signedOut')
      d.link = 'up'
      await start(w, d, at < 0 ? null : at)
      if (d.process.dead) await start(w, d)
      else if (at >= 0) break
      expect(says(d).user).toBeNull()
      expect(copyOf(d.process).workouts).toEqual([])
      expect(await w.inside(d.process, () => says(d).keptChanges())).toMatchObject([{ uid: 'me', server: 'https://gym.example.com' }])
      w.inside(d.process, () => signIn(d.process))
      await online(w, d)
      expectAll(w, d, [true, true, false])
      expect(inFile(d).stashes).toEqual({})
      expect(oldOf(d)).toEqual({})
    }
    expect(at).toBeGreaterThan(2)
  })

  it('a file that cannot be read: the app does not start, keeps everything as it is, and can try again', async () => {
    for (const name of ['opengym-state.json', 'opengym-state-owner.json', 'opengym-remote.json', 'forklift-save.json']) {
      const { w, d } = phone(release, 'waiting')
      d.link = 'up'
      const all = [new Map(d.storage), new Map(d.files)]
      const files = saveFilePlugin(d)
      d.saveFile = { ...files, read: async o => { if (o.name === name) throw new Error('EIO'); return files.read(o) } }
      expect((await start(w, d))?.message).toBe('EIO')
      expect([d.storage, d.files]).toEqual(all)
      expect(d.answers).toBe(0)
      d.saveFile = files
      await start(w, d)
      await online(w, d)
      expectAll(w, d, [true, true, false])
    }
  })

  it('no room for the new save: the app goes on and says so, all is sent, and the old one stays until there is room', async () => {
    const { w, d } = phone(release, 'waiting')
    fill(d, null, 0)
    const old = oldOf(d)
    await start(w, d)
    expect(says(d).unsaved).toBe(true)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(oldOf(d)).toEqual(old)
    w.kill(d)
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    fill(d, null)
    w.kill(d)
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(oldOf(d)).toEqual({})
    expect(says(d).unsaved).toBe(false)
  })
})

describe.each(['v0.65.1', 'v0.69.0'])('a phone with the one save of %s, updated to this version', release => {
  const { phones } = SAVES[release]
  const FILE = 'DATA/forklift-save.json'
  const was = JSON.parse(phones.waiting.files[FILE])

  it('without a connection: all is there, and what waits still waits, with the time it was made at', async () => {
    const { w, d } = phone(release, 'waiting')
    await start(w, d)
    expect(copyOf(d.process)).toMatchObject(was.S)
    expect(says(d)).toMatchObject({ user: { id: 'me' }, ready: true, unsaved: false })
    expect(w.inside(d.process, () => says(d).unsyncedChanges())).toMatchObject({ owed: true })
    w.inside(d.process, () => edit(d.process, S => { S.active.entries[0].sets[2].done = true }))
    await w.idle()
    const { v, owner, pairing, sync } = inFile(d)
    expect({ v, owner, pairing }).toEqual({ v: 2, owner: 'me', pairing: was.pairing })
    // Of all else in the copy it is not known what the server had: that is edited by nobody.
    const edited = Object.entries(sync.pending).filter(([, e]) => e.at)
    expect(Object.fromEntries(edited.map(([key, e]) => [key, e.at]))).toEqual(Object.fromEntries(Object.entries(was.sync.edits).map(([key, e]) => [key.replace(/^weigh_in:.*/, '$&.0'), e.at])))
    w.kill(d)
    await start(w, d)
    expect(ticks(copyOf(d.process))).toEqual([true, true, true])
    await online(w, d)
    expectAll(w, d, [true, true, true])
    expect(inFile(d).sync.pending).toEqual({})
    expect(w.inside(d.process, () => says(d).setAsideList())).toEqual({ pieces: [], copies: [] })
  })

  it('put in another order without a connection: it stays so', async () => {
    const { w, d } = phone(release, 'waiting')
    const save = JSON.parse(d.files.get(FILE))
    save.S.routines.reverse()
    save.S._ts = w.clock - 1000
    d.files.set(FILE, JSON.stringify(save))
    await start(w, d)
    await online(w, d)
    expect(w.server.profile().routines.map(r => r.name)).toEqual(['Pull B', 'Push'])
    expect(copyOf(d.process).routines.map(r => r.name)).toEqual(['Pull B', 'Push'])
  })

  it.each(['waiting', 'stoppedWriting', 'stoppedMoving'])('%s: all of it gets to the server, whether or not the batch had, also stopped at any write until then', async state => {
    for (const got of [true, false]) {
      let at = 0
      for (; ; at++) {
        const { w, d } = phone(release, state, { got })
        d.link = 'up'
        await start(w, d, at)
        await online(w, d)
        const { dead } = d.process
        if (dead) {
          await start(w, d)
          await online(w, d)
        }
        expectAll(w, d, [true, true, false])
        expect(inFile(d)).toMatchObject({ v: 2, sync: { pending: {} } })
        if (!dead) break
      }
      expect(at).toBeGreaterThan(5)
    }
  })

  it('the copy kept at a sign-out is given back when the same account signs in, also stopped at any write until then', async () => {
    let at = -1
    for (; ; at++) {
      const { w, d } = phone(release, 'signedOut')
      d.link = 'up'
      await start(w, d, at < 0 ? null : at)
      const { dead } = d.process
      if (dead) await start(w, d)
      expect(says(d).user).toBeNull()
      expect(copyOf(d.process).workouts).toEqual([])
      expect(await w.inside(d.process, () => says(d).keptChanges())).toMatchObject([{ uid: 'me', server: 'https://gym.example.com' }])
      if (at >= 0) w.stopIn(d, at)
      w.inside(d.process, () => signIn(d.process))
      await online(w, d)
      const stopped = d.process.dead
      if (stopped) {
        await start(w, d)
        await online(w, d)
        if (!says(d).user) w.inside(d.process, () => signIn(d.process))
        await online(w, d)
      }
      expectAll(w, d, [true, true, false])
      expect(inFile(d).stashes).toEqual({})
      if (at >= 0 && !dead && !stopped) break
    }
    expect(at).toBeGreaterThan(2)
  })

  it('no room to write it anew: the app goes on and says so, and all is sent', async () => {
    const { w, d } = phone(release, 'waiting')
    fill(d, null, 0)
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(says(d).unsaved).toBe(true)
    expect(inFile(d)).toEqual(was)
    fill(d, null)
    w.kill(d)
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(says(d).unsaved).toBe(false)
    expect(inFile(d).v).toBe(2)
  })
})

describe('a browser with the save of v0.65.0', () => {
  function browser() {
    const { w, d } = phone('v0.65.0', 'waiting')
    d.phone = false
    d.files.clear()
    for (const [k, v] of d.storage) d.storage.set(k, v.replaceAll('https://gym.example.com', location.origin))
    d.link = 'up'
    return { w, d }
  }

  it('stopped at any write: all of it gets to the server, and the old one goes', async () => {
    let at = 0
    for (; ; at++) {
      const { w, d } = browser()
      await start(w, d, at)
      await online(w, d)
      if (!d.process.dead) break
      await start(w, d)
      await online(w, d)
      expectAll(w, d, [true, true, false])
      expect(oldOf(d)).toEqual({})
    }
    expect(at).toBeGreaterThan(10)
  })

  it('with no room for the two of them: once all is sent, the new one takes the place of the old', async () => {
    const { w, d } = browser()
    fill(d, 100)
    await start(w, d)
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(oldOf(d)).toEqual({})
    expect(says(d).unsaved).toBe(false)
    expect(JSON.parse(d.storage.get('forklift.save')).S.workouts).toHaveLength(4)
  })

  it('the same with a sign-in that is over: signing in again is possible, and makes the room', async () => {
    const { w, d } = browser()
    fill(d, 100)
    d.session = false
    await start(w, d)
    await online(w, d)
    expect(mustSignIn(d.process)).toBe(true)
    w.inside(d.process, () => signIn(d.process))
    await online(w, d)
    expectAll(w, d, [true, true, false])
    expect(says(d).unsaved).toBe(false)
  })
})

// A browser nobody opened for a long time: all it had was sent back then, and the server went on without it.
describe.each(Object.keys(SAVES).filter(r => r !== 'v0.61.1'))('a browser with the save of %s and nothing unsent', release => {
  it.each([true, false])('takes the server\'s copy, and sends nothing old over it, also stopped at any write (still signed in: %s)', async session => {
    let at = 0
    for (; ; at++) {
      const { w, d } = phone(release, 'waiting', { got: false })
      d.phone = false
      const text = d.storage.get('gym_state_v1') ?? d.files.get('DATA/forklift-save.json')
      const asSent = S => {
        const { workouts, routines, bodyweight, customEx, measurements = [], restSec, exNotes } = w.server.profile()
        const days = release === 'v0.71.4' ? bodyweight : bodyweight.map(({ d, w }) => ({ d, w })) // no `ins` before v0.70
        return { ...S, workouts, routines, bodyweight: days, customEx, measurements, restSec, exNotes, active: null }
      }
      if (release === 'v0.65.0') {
        d.storage.set('gym_state_v1', JSON.stringify(asSent(JSON.parse(text))))
        d.storage.set('gym_records', JSON.stringify({ ...JSON.parse(d.storage.get('gym_records')), edits: {} }))
        d.storage.delete('gym_dirty')
      } else {
        const save = JSON.parse(text)
        const { edits, pending, ...sync } = save.sync
        d.storage.set('forklift.save', JSON.stringify({ ...save, S: asSent(save.S), sync: { ...sync, ...(pending ? { pending: {} } : { edits: {} }) } }))
      }
      d.files.clear()
      for (const [k, v] of d.storage) d.storage.set(k, v.replaceAll('https://gym.example.com', location.origin))

      const was = w.server.profile()
      const now = JSON.parse(JSON.stringify(was))
      now.workouts = now.workouts.filter(x => x.id !== 'w2')
      now.workouts[0].note = 'corrected elsewhere'
      now.workouts.push({ ...now.workouts[0], id: 'later', d: '2026-12-02', note: 'made later' })
      now.routines.reverse()
      now.bodyweight = now.bodyweight.slice(1)
      now.restSec = 120
      now.exNotes = { row: 'slowly' }
      now.tz = Intl.DateTimeFormat().resolvedOptions().timeZone // the app notes that by itself
      w.server.writeDiff(was, now, w.clock - 1000)
      const there = w.server.snapshot()

      d.link = 'up'
      d.session = session
      await start(w, d, at)
      await online(w, d)
      let dead = false
      const again = async () => {
        if (!d.process.dead) return
        dead = true
        await start(w, d)
        await online(w, d)
      }
      await again()
      for (let n = 0; n < 3 && mustSignIn(d.process); n++) {
        w.inside(d.process, () => signIn(d.process))
        await online(w, d)
        await again()
      }
      expect(w.server.snapshot()).toEqual(there)
      const { workouts, routines, bodyweight, restSec, exNotes } = w.server.profile()
      expect(notes(w.server.profile())).toMatchObject({ w1: 'corrected elsewhere', later: 'made later' })
      expect(copyOf(d.process)).toMatchObject({ workouts, routines, bodyweight, restSec, exNotes })
      expect(w.inside(d.process, () => inStep(d.process))).toBe(true)
      expect(JSON.parse(d.storage.get('forklift.save')).sync.pending).toEqual({})
      expect(w.inside(d.process, () => says(d).setAsideList())).toEqual({ pieces: [], copies: [] })
      expect(sim.toasts).toEqual([])
      expect(oldOf(d)).toEqual({})
      if (!dead) break
    }
    expect(at).toBeGreaterThan(1)
  })
})

// The weigh-ins and measurements of v0.71, each day of them one record: corrected, deleted, weighed again, moved and
// brought back, all of it without a connection, and before that a batch that was never answered.
describe('a phone with v0.71.4 whose weigh-ins wait, updated to this version', () => {
  const READINGS = [
    ['2026-11-20.0', '2026-11-20', 80], ['2026-11-20.k', '2026-11-20', 80.5],
    ['2026-11-21.a', '2026-11-21', 81.8], ['2026-11-21.b', '2026-11-21', 82],
    ['2026-11-23.d', '2026-11-23', 85],
    ['2026-11-24.l', '2026-11-24', 86.5],
    ['2026-11-26.g', '2026-11-26', 88], ['2026-11-26.i', '2026-11-26', 89],
    ['2026-11-27.j', '2026-11-27', 90],
    ['2026-11-28.f', '2026-11-28', 87],
    ['2026-12-01.0', '2026-12-01', 79.5],
  ]
  // Whole days deleted here, or moved to another, which had not been sent: what was in them, by the ids of now, only the
  // server knows. They come back, and that is said.
  const BACK = [['2026-11-22.c', '2026-11-22', 83], ['2026-11-24.e', '2026-11-24', 86], ['2026-11-25.f', '2026-11-25', 87]]
  const sorted = rows => [...rows].sort(([a], [b]) => (a < b ? -1 : 1))
  const ALL = sorted([...READINGS, ...BACK])
  const read = S => S.bodyweight.flatMap(b => b.ins.map(r => [r.id, b.d, r.w]))
  function expectReadings(w, d) {
    const S = w.server.profile()
    expect(sorted(read(S))).toEqual(ALL)
    expect(S.measurements).toMatchObject([{ id: '2026-11-20|5012', waist: 83 }])
    expect(copyOf(d.process).bodyweight).toEqual(S.bodyweight)
    // What was deleted of a day that has another, for Health Connect.
    expect(Object.keys(S.weighInsGone).sort()).toEqual(['2026-11-23.h1'])
    expect(copyOf(d.process).measurements).toEqual(S.measurements)
    expect(w.inside(d.process, () => inStep(d.process))).toBe(true)
    expect(w.inside(d.process, () => says(d).setAsideList().pieces)).toEqual([])
    // Nothing goes by a name of before, but a measurement, which keeps it.
    expect([...w.server.recs.values()].filter(r => r.kind === 'weigh_in' && /\||^[\d-]+$/.test(r.id))).toEqual([])
  }

  it('without a connection: all is there, and counts as not sent', async () => {
    const { w, d } = phone('v0.71.4', 'waiting')
    await start(w, d)
    expect(read(copyOf(d.process))).toEqual(READINGS)
    expect(sim.toasts).toEqual([expect.stringMatching(UNDONE)])
    expect(w.inside(d.process, () => says(d).unsyncedChanges())).toMatchObject({ owed: true })
    // An edit, a stop and another start: the same, from the new save.
    w.inside(d.process, () => edit(d.process, S => { S.restSec = 76 }))
    await w.idle()
    w.kill(d)
    await start(w, d)
    expect(read(copyOf(d.process))).toEqual(READINGS)
    await online(w, d)
    expectReadings(w, d)
  })

  it('all of it gets to the server, whether or not the batch had, also stopped at any write until then', async () => {
    for (const got of [true, false]) {
      let at = 0
      for (; ; at++) {
        const { w, d } = phone('v0.71.4', 'waiting', { got })
        d.link = 'up'
        await start(w, d, at)
        await online(w, d)
        const { dead } = d.process
        if (dead) {
          await start(w, d)
          await online(w, d)
        }
        expectReadings(w, d)
        if (!dead) break
      }
      expect(at).toBeGreaterThan(5)
    }
  })

  it('the copy kept at a sign-out goes on the same way', async () => {
    const { w, d } = phone('v0.71.4', 'signedOut')
    d.link = 'up'
    await start(w, d)
    w.inside(d.process, () => signIn(d.process))
    await online(w, d)
    expect(says(d).user?.id).toBe('me')
    expectReadings(w, d)
  })

  it('what another device did meanwhile stays: a reading more on a day that was deleted or edited here', async () => {
    const { w, d } = phone('v0.71.4', 'waiting')
    const S = w.server.profile()
    const more = JSON.parse(JSON.stringify(S))
    for (const day of ['2026-11-22', '2026-11-26'])
      more.bodyweight.find(b => b.d === day).ins.push({ id: 'other ' + day, d: day, at: '23:00', w: 70, t: 7 })
    w.server.writeDiff(S, more, w.clock - 1)
    await start(w, d)
    await online(w, d)
    const ids = sorted(read(w.server.profile())).map(([id]) => id)
    expect(ids).toEqual(sorted([...ALL, ['other 2026-11-22'], ['other 2026-11-26']]).map(([id]) => id))
    expect(read(copyOf(d.process)).map(([id]) => id).sort()).toEqual(ids)
  })

  it('and what it did to a reading that was not touched here, on a day that was edited here', async () => {
    const { w, d } = phone('v0.71.4', 'waiting')
    const S = w.server.profile()
    const next = JSON.parse(JSON.stringify(S))
    // "b" of the 21st is deleted there and "g" of the 26th corrected, before the edits of this phone.
    next.bodyweight.find(b => b.d === '2026-11-21').ins.splice(1, 1)
    next.bodyweight.find(b => b.d === '2026-11-26').ins[0].w = 70
    w.server.writeDiff(S, next, w.server.recs.get('weigh_in:2026-11-21.b').at + 1)
    await start(w, d)
    await online(w, d)
    const want = ALL.filter(([id]) => id !== '2026-11-21.b').map(r => (r[0] === '2026-11-26.g' ? [r[0], r[1], 70] : r))
    expect(sorted(read(w.server.profile()))).toEqual(want)
    expect(sorted(read(copyOf(d.process)))).toEqual(want)
  })

  it('one that was deleted and weighed again the same day may be back beside the new one, and that is said', async () => {
    const { w, d } = phone('v0.71.4', 'waiting')
    const save = JSON.parse(d.files.get('DATA/forklift-save.json'))
    save.sync.pending = Object.fromEntries(Object.entries(save.sync.pending).filter(([key]) => !key.startsWith('weigh_in:') || key.includes('2026-11-24')))
    for (const day of w.server.profile().bodyweight) if (!save.S.bodyweight.some(b => b.d === day.d)) save.S.bodyweight.push({ ...day, t: 1000 })
    d.files.set('DATA/forklift-save.json', JSON.stringify(save))
    await start(w, d)
    await online(w, d)
    expect(read(w.server.profile()).filter(([, day]) => day === '2026-11-24').map(([, , kg]) => kg)).toEqual([86, 86.5])
    expect(sim.toasts).toEqual([expect.stringMatching(UNDONE)])
  })

  // v0.70 took the times over from the version before as guesses, until it had read everything once.
  it('opened only without a connection since v0.69, and its session has ended: what was deleted goes, and nothing is set aside', async () => {
    const { w, d } = phone('v0.71.4', 'waiting', { got: false })
    const save = JSON.parse(d.files.get('DATA/forklift-save.json'))
    for (const t of Object.values(save.sync.confirmed)) t.guess = true
    save.sync.cursor = 0
    d.files.set('DATA/forklift-save.json', JSON.stringify(save))
    d.link = 'up'
    d.session = false
    await start(w, d)
    await online(w, d)
    expect(mustSignIn(d.process)).toBe(true)
    w.inside(d.process, () => signIn(d.process))
    await online(w, d)
    expect(notes(w.server.profile())).toEqual(NOTES)
    expectReadings(w, d)
  })
})
