// @vitest-environment happy-dom

/* Data safety on the phone (owner, 2026-10-14: "make sure data is never ever lost"). A phone in
   local mode has no server: the file mirror in the app's data directory is the copy that survives
   a WebView whose storage iOS evicted, or localStorage the WebView had not written to disk yet when
   the app was killed. Real modules: store/useStore.ts, lib/mobile.ts. Mocked: the Capacitor
   plugins, with an in-memory Directory.Data. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noRoomFor } from '../test/utils/phone-files.ts'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), at: null }
})
vi.mock('@capacitor/filesystem', async () => (await import('../test/utils/phone-files.ts')).phoneFiles(h))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: () => ({}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

const readFile = name => { const v = h.files.get('DATA/' + name); return v == null ? null : JSON.parse(v) }
const tick = () => new Promise(r => setTimeout(r, 20))
const workout = id => ({ id, d: '2026-10-10', start: 1, end: 2, entries: [] })

let stores = []
async function freshStore() {
  vi.resetModules()
  const { useStore } = await import('./useStore.ts')
  stores.push(useStore)
  return useStore
}
// A phone in local mode with a history and a workout running, in localStorage and in the file.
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

  it('a ticked set is in the file at once, not after the usual wait', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets[0].done = true })
    await tick()                                    // far less than the 800 ms of other changes
    expect(readFile('opengym-state.json').active.entries[0].sets.map(x => x.done)).toEqual([true, false])
    expect(h.files.has('DATA/opengym-state.next.json')).toBe(false)
  })

  // #1089: a value typed into a set is not a move. Typing "102.5" used to write the whole
  // profile to the file five times; it waits the usual 800 ms like any other change.
  it('a typed weight waits the usual 800 ms, and goes once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    await useStore.getState().saveNow()            // the start's own save
    const fs = (await import('@capacitor/filesystem')).Filesystem
    const writes = vi.spyOn(fs, 'writeFile')
    for (const w of [1, 10, 102, 102.5]) useStore.getState().update(s => { s.active.entries[0].sets[0].w = w })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets[0].w).toBe(60)
    await new Promise(r => setTimeout(r, 850))
    expect(readFile('opengym-state.json').active.entries[0].sets[0].w).toBe(102.5)
    expect(writes.mock.calls.filter(([o]) => o.path === 'opengym-state.next.json')).toHaveLength(1)   // the whole copy, once
  })

  it('an added set and a ticked side are in the file at once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 8, done: false }) })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets).toHaveLength(3)
    useStore.getState().update(s => { s.active.entries[0].sets[2] = { w: 60, r: 8, done: false, sides: { L: { w: 60, r: 4, done: true }, R: { w: 60, r: 4, done: false } } } })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets[2].sides.L.done).toBe(true)
  })

  it('a finished workout is in the file at once too', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push({ ...s.active, end: 9000 }); s.active = null })
    await tick()
    const file = readFile('opengym-state.json')
    expect(file.active).toBeNull()
    expect(file.workouts.map(w => w.id)).toEqual(['w1', 'w2', 'run'])
  })

  it('storage evicted: the file brings everything back, and the store says ready only then', async () => {
    await localPhone()
    localStorage.clear()
    const useStore = await freshStore()
    expect(useStore.getState().ready).toBe(false)
    expect(useStore.getState().S.workouts).toEqual([])
    await useStore.getState().boot()
    expect(useStore.getState().ready).toBe(true)
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    expect(useStore.getState().S.active.id).toBe('run')
  })

  it('a workout broken in the file stays as storage has it, and the rest comes from the file', async () => {
    const S = await localPhone()
    h.files.set('DATA/opengym-state.json', JSON.stringify({ ...S, _ts: 6000, restSec: 75, workouts: [workout('w1'), { id: 'w2' }, workout('w3')] }))
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().S.workouts).toEqual([workout('w1'), workout('w2'), workout('w3')])
    expect(useStore.getState().S.restSec).toBe(75)
  })

  it('saveNow writes the copy to the file without waiting', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.restSec = 75 })
    expect(readFile('opengym-state.json').restSec).not.toBe(75)
    await useStore.getState().saveNow()
    expect(readFile('opengym-state.json').restSec).toBe(75)
  })

  it('going to the background (Capacitor\'s pause) writes a change still waiting', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.restSec = 80 })
    document.dispatchEvent(new Event('pause'))
    await tick()
    expect(readFile('opengym-state.json').restSec).toBe(80)
  })

  describe('with no room for the file (#502)', () => {
    const FILE = 'opengym-state.json'
    const tick1 = s => { s.active.entries[0].sets[0].done = true }
    const tick2 = s => { s.active.entries[0].sets[1].done = true }
    const done = S => S.active.entries[0].sets.map(x => x.done)
    let useStore
    const open = async () => { useStore = await freshStore(); await useStore.getState().boot(); await useStore.getState().saveNow() }
    beforeEach(async () => { await localPhone(); await open() })

    it('logging goes on, the last good file stays and is still named by its owner file, and it is said until a save works', async () => {
      const before = readFile(FILE)
      expect(useStore.getState().unsaved).toBe(false)
      h.at = noRoomFor(FILE)
      useStore.getState().update(tick1)
      await tick()
      expect(done(useStore.getState().S)).toEqual([true, false])
      expect(useStore.getState().unsaved).toBe(true)
      expect(readFile(FILE)).toEqual(before)
      expect(readFile('opengym-state-owner.json').before.ts).toBe(before._ts)
      expect(await useStore.getState().saveNow()).toBe(false)

      h.at = null // room again: the next change saves them both
      useStore.getState().update(tick2)
      await tick()
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(readFile(FILE))).toEqual([true, true])
      expect(readFile('opengym-state-owner.json').ts).toBe(readFile(FILE)._ts)
    })

    it('no room for the owner file: the save failed, and neither of the two is touched', async () => {
      h.at = noRoomFor('opengym-state-owner.json')
      const before = [readFile(FILE), readFile('opengym-state-owner.json')]
      useStore.getState().update(tick1)
      await tick()
      expect(useStore.getState().unsaved).toBe(true)
      expect([readFile(FILE), readFile('opengym-state-owner.json')]).toEqual(before)
    })

    it('going to the background tries once more, without a change', async () => {
      h.at = noRoomFor(FILE)
      useStore.getState().update(tick1)
      await tick()
      h.at = null
      document.dispatchEvent(new Event('pause'))
      await tick()
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(readFile(FILE))).toEqual([true, false])
    })

    it('saves in quick succession, one failing in between: the last one counts', async () => {
      let n = 0
      h.at = (step, path) => { if (step === 'written' && path === 'opengym-state.next.json' && ++n === 2) throw new Error('No space left on device') }
      useStore.getState().update(tick1)
      useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 8, done: false }) })
      useStore.getState().update(tick2)
      await tick()
      expect(n).toBe(3)
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(readFile(FILE))).toEqual([true, true, false])
    })

    it('localStorage refused but the file written: nothing is only in memory', async () => {
      const set = localStorage.setItem.bind(localStorage)
      const full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => { if (k === 'gym_state_v1') throw new DOMException('quota', 'QuotaExceededError'); set(k, v) })
      useStore.getState().update(tick1)
      await tick()
      full.mockRestore()
      expect(useStore.getState().unsaved).toBe(false)
      expect(done(readFile(FILE))).toEqual([true, false])
    })

    it('killed between the two steps of the move, with storage evicted: the new copy comes back', async () => {
      let reached
      const there = new Promise(r => { reached = r })
      h.at = (step, path) => (step === 'moving' && path === FILE ? (reached(), new Promise(() => {})) : undefined)
      useStore.getState().update(tick1)
      await there
      expect(h.files.has('DATA/' + FILE)).toBe(false)
      h.at = null
      localStorage.clear()
      await open()
      expect(done(useStore.getState().S)).toEqual([true, false])
      expect(done(readFile(FILE))).toEqual([true, false])
    })
  })
})
