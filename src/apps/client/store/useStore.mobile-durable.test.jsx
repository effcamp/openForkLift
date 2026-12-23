// @vitest-environment happy-dom

/* Data safety on the phone (owner, 2026-10-14: "make sure data is never ever lost"): every change is in the phone's
   file at once, so a set that was ticked survives the app being killed right after. Real modules: store/useStore.ts,
   lib/save-file.ts. Mocked: the Capacitor plugins, with an in-memory data directory. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noRoomFor } from '../test/utils/phone-files.ts'
import { openPhone, savedIn } from '../test/utils/saved.ts'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), at: null }
})
vi.mock('@capacitor/filesystem', async () => (await import('../test/utils/phone-files.ts')).phoneFiles(h))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', async () => {
  const plugins = (await import('../test/utils/phone-files.ts')).pluginsWith(h)
  return { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: plugins }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

const inFile = () => savedIn(h.files).S
const tick = () => new Promise(r => setTimeout(r, 20))
const workout = id => ({ id, d: '2026-10-10', start: 1, end: 2, entries: [] })

let stores = []
async function freshStore() {
  const useStore = await openPhone()
  stores.push(useStore)
  return useStore
}
// A phone without a server as an earlier version left it, with a history and a workout running, in its storage and in
// its file.
async function localPhone() {
  const { DEF } = await import('./useStore.ts')
  const S = { ...JSON.parse(JSON.stringify(DEF)), _ts: 5000, workouts: [workout('w1'), workout('w2')],
    active: { id: 'run', d: '2026-10-14', start: 4000, cur: 0, entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] } }
  h.files.clear()
  localStorage.clear()
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(S))
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  localStorage.setItem('gym_guest', '1')
  return S
}

afterEach(async () => {
  window.dispatchEvent(new Event('pagehide'))
  await tick()
  for (const s of stores) s.setState({ user: null, ready: false })
  stores = []
  localStorage.clear()
})

// Each test loads the store afresh: slow on a busy machine, so a longer limit than the default.
describe('a phone with no server', { timeout: 30000 }, () => {
  beforeEach(() => { h.files.clear(); h.at = null })

  it('a ticked set is in the file at once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets[0].done = true })
    await tick()
    expect(inFile().active.entries[0].sets.map(x => x.done)).toEqual([true, false])
    expect(h.files.has('DATA/forklift-save.next.json')).toBe(false)
  })

  // #1089: typing "102.5" is four changes, and writing takes longer than that: what comes while one is on its way goes
  // with the next, however much it is.
  it('a typed weight is in the file at once, and does not queue up a write for every key', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().saveNow()
    let writes = 0
    let goOn
    h.at = step => (step === 'write' && ++writes === 1 ? new Promise(r => { goOn = r }) : undefined)
    for (const w of [1, 10, 102, 102.5]) {
      useStore.getState().update(s => { s.active.entries[0].sets[0].w = w })
      await tick()
    }
    goOn()
    await tick()
    expect(inFile().active.entries[0].sets[0].w).toBe(102.5)
    expect(writes).toBe(2)
  })

  it('an added set and a ticked side are in the file at once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 8, done: false }) })
    await tick()
    expect(inFile().active.entries[0].sets).toHaveLength(3)
    useStore.getState().update(s => { s.active.entries[0].sets[2] = { w: 60, r: 8, done: false, sides: { L: { w: 60, r: 4, done: true }, R: { w: 60, r: 4, done: false } } } })
    await tick()
    expect(inFile().active.entries[0].sets[2].sides.L.done).toBe(true)
  })

  it('a finished workout is in the file at once too', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push({ ...s.active, end: 9000 }); s.active = null })
    await tick()
    const file = inFile()
    expect(file.active).toBeNull()
    expect(file.workouts.map(w => w.id)).toEqual(['w1', 'w2', 'run'])
  })

  it('storage evicted: the old file brings everything back', async () => {
    await localPhone()
    localStorage.clear()
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    expect(useStore.getState().S.active.id).toBe('run')
  })

  it('an old file that is later than the storage, with a workout broken in it: the storage\'s copy goes on, and the file is kept whole beside it', async () => {
    const S = await localPhone()
    const file = { ...S, _ts: 6000, restSec: 75, workouts: [workout('w1'), { id: 'w2' }, workout('w3')] }
    h.files.set('DATA/opengym-state.json', JSON.stringify(file))
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts).toEqual([workout('w1'), workout('w2')])
    const [kept] = await useStore.getState().keptChanges()
    expect(await useStore.getState().keptState(kept.server, kept.uid, kept.at)).toMatchObject({ restSec: 75, workouts: file.workouts })
  })

  it('saveNow answers once the copy is in the file', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.restSec = 75 })
    expect(await useStore.getState().saveNow()).toBe(true)
    expect(inFile().restSec).toBe(75)
  })

  describe('with no room for the file (#502)', () => {
    const FILE = 'forklift-save.json'
    const tick1 = s => { s.active.entries[0].sets[0].done = true }
    const tick2 = s => { s.active.entries[0].sets[1].done = true }
    const done = S => S.active.entries[0].sets.map(x => x.done)
    let useStore
    const open = async () => { useStore = await freshStore(); await useStore.getState().boot(); await useStore.getState().saveNow() }
    beforeEach(async () => { await localPhone(); await open() })

    it('logging goes on, the last good file stays, and it is said until a save works', async () => {
      const before = inFile()
      expect(useStore.getState().unsaved).toBe(false)
      h.at = noRoomFor(FILE)
      useStore.getState().update(tick1)
      await tick()
      expect(done(useStore.getState().S)).toEqual([true, false])
      expect(useStore.getState().unsaved).toBe(true)
      expect(inFile()).toEqual(before)
      expect(await useStore.getState().saveNow()).toBe(false)

      h.at = null // room again: the next change saves them both
      useStore.getState().update(tick2)
      await tick()
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(inFile())).toEqual([true, true])
    })

    it('going to the background tries once more, without a change', async () => {
      h.at = noRoomFor(FILE)
      useStore.getState().update(tick1)
      await tick()
      h.at = null
      document.dispatchEvent(new Event('pause'))
      await tick()
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(inFile())).toEqual([true, false])
    })

    it('saves in quick succession, one failing in between: the last one counts', async () => {
      let n = 0
      h.at = (step, path) => { if (step === 'written' && path === 'forklift-save.next.json' && ++n === 2) throw new Error('No space left on device') }
      useStore.getState().update(tick1)
      await tick()
      useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 8, done: false }) })
      await tick()
      expect(useStore.getState().unsaved).toBe(true)
      useStore.getState().update(tick2)
      await tick()
      expect(n).toBe(3)
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(inFile())).toEqual([true, true, false])
    })

    it.each(['write', 'written', 'move'])('killed at the %s of a save: the one before is there', async at => {
      let reached
      const there = new Promise(r => { reached = r })
      h.at = (step, path) => (step === at && path.replace('.next.', '.') === FILE ? (reached(), new Promise(() => {})) : undefined)
      useStore.getState().update(tick1)
      await there
      h.at = null
      await open()
      expect(done(useStore.getState().S)).toEqual([false, false])
      useStore.getState().update(tick2)
      await tick()
      expect(done(inFile())).toEqual([false, true])
    })
  })
})
