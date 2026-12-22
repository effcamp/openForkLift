// @vitest-environment happy-dom

/* Storage full: the copy could no longer be saved, but the marker and the dirty flag (small keys)
   still could, before they were all one save. A pull adopted another device's workouts in memory and moved the marker to their
   revision; after a restart the older saved copy loaded as one in step with that revision, said
   "synced", and its next push (a matching conditional one) deleted those workouts from the
   server and from the other device. (QA 2026-10-06, also in v1.3.9.) The same holds for what the
   device agreed with the server about each record: it is never saved ahead of the copy. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ api: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => h.api(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: () => {} }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

import { recordServer } from './record-server.test-helper.js'
import { SAVE, putSave } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const w = (id, d = '2026-09-01') => ({ id, d, start: 1, end: 2, entries: [] })
const ids = st => (st?.workouts || []).map(x => x.id).sort()

let srv
const server = doc => { srv = recordServer(h.api = vi.fn(), doc) }
async function openApp() {
  vi.resetModules()
  const m = await import('./useStore.ts')
  m.useStore.setState({ user: { id: 'u1' }, ready: true })
  return m
}

let full = false
const realSet = Storage.prototype.setItem
// (spied before the first write: happy-dom keeps the method a storage first used)
vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
  if (full && k === SAVE) throw new DOMException('quota', 'QuotaExceededError')
  return realSet.call(this, k, v)
})
beforeEach(() => {
  localStorage.clear(); full = false
  putSave({ owner: 'u1' })
})
afterEach(() => { localStorage.clear() })

describe('a full storage never lets the marker run ahead of the saved copy', () => {
  it('a restart after a pull that could not be saved merges, and the other device\'s workouts stay', async () => {
    let m = await openApp()
    const DEF = m.DEF
    server({ ...clone(DEF), _ts: 100, workouts: [w('w1')], _rev: 1 })
    await m.useStore.getState().pullState()          // in step at rev 1, saved
    full = true
    srv.write({ ...srv.doc(), workouts: [w('w1'), w('b1', '2026-09-02'), w('b2', '2026-09-03')] })
    await m.useStore.getState().pullState()          // adopted in memory, not saved
    expect(ids(m.useStore.getState().S)).toEqual(['b1', 'b2', 'w1'])
    // restart, still full
    m = await openApp()
    expect(ids(m.useStore.getState().S)).toEqual(['w1'])   // the older saved copy
    await m.useStore.getState().pullState()
    m.useStore.getState().update(s => { s.restSec = 45 })
    await m.useStore.getState().pushState()
    expect(ids(srv.doc())).toEqual(['b1', 'b2', 'w1'])
    expect(srv.doc().restSec).toBe(45)
  })

  it('nor the times of edits: one saved before the storage was full goes up after a restart', async () => {
    let m = await openApp()
    const clock = vi.spyOn(Date, 'now')
    const at = Date.now()
    server({ ...clone(m.DEF), _ts: 100, workouts: [w('w1'), w('w2')], _rev: 1 })
    await m.useStore.getState().pullState()
    m.useStore.getState().update(s => { s.workouts[0].note = 'saved' })
    await Promise.resolve() // saved once what runs is through
    full = true
    clock.mockReturnValue(at + 60_000)
    m.useStore.getState().update(s => { s.workouts[0].note = 'not saved'; s.workouts[1].note = 'nor this' })
    await Promise.resolve()
    expect(m.useStore.getState().unsaved).toBe(true)
    m = await openApp()
    full = false
    await m.useStore.getState().pullState()
    clock.mockRestore()
    expect(srv.doc().workouts.map(x => x.note)).toEqual(['saved', undefined])
  })
})
