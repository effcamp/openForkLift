// Vitest setup, run before every test file (vite.config.js test.setupFiles).
//
// Node 24 and later ship a Web Storage of their own: `localStorage` sits on the global and is
// unusable unless node was started with --localstorage-file (undefined, or a getter that throws).
// Vitest's happy-dom environment does not overwrite a global that already exists, so a happy-dom
// test got Node's instead of happy-dom's and the first getItem threw: 565 failures on Node 26
// (#733). Node 22, which CI uses, has none, and nothing here changes anything there.
//
// The stand-in is happy-dom's own Storage, and the `Storage` global goes with it: the multi-tab
// and quota tests patch Storage.prototype.setItem, and Node's Storage class would leave that
// patch on a prototype nobody uses.
//
// happy-dom is imported only when the file runs in a DOM environment: a top-level import loaded it
// into every test file, node-environment ones included, which cost about 0.1 s per file.

import { vi } from 'vitest'

// `in`, not reading s.getItem: happy-dom binds a method onto the instance the first time it is
// read, and then a test that patches Storage.prototype.setItem (the multi-tab and quota tests)
// never sees the calls.
const usable = s => s != null && typeof s === 'object' && 'getItem' in s && 'setItem' in s

export function ensureWebStorage(g, Storage) {
  // Only a DOM environment; a node-environment test that wants storage brings its own stub.
  if (typeof g.document === 'undefined') return
  for (const key of ['localStorage', 'sessionStorage']) {
    let current
    try { current = g[key] } catch { current = null }
    if (usable(current)) continue
    Object.defineProperty(g, key, { value: new Storage(), configurable: true, writable: true })
    if (g.Storage !== Storage) Object.defineProperty(g, 'Storage', { value: Storage, configurable: true, writable: true })
  }
}

if (typeof document !== 'undefined') {
  const { Storage } = await import('happy-dom')
  ensureWebStorage(globalThis, Storage)
}

// Many screen tests stand a plain function in for the store (useStore(sel) over a fixed S), with
// none of its subscribe(), which the gym records' queries follow. For those the record hooks read
// the stand-in directly; a test on the real store gets the real queries.
vi.mock('./data/gym-records.ts', async importActual => {
  const { useStore } = await import('./store/useStore.ts')
  if (typeof useStore.subscribe === 'function') return importActual()
  const list = field => () => useStore(s => s.S)?.[field] ?? []
  return {
    useWorkouts: list('workouts'),
    useRoutines: list('routines'),
    useWeighIns: list('bodyweight'),
    useMeasurements: list('measurements'),
    editGymRecords: edit => useStore.getState().update(edit)
  }
})
