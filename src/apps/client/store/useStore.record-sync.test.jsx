// @vitest-environment happy-dom

/* Per-record sync (root docs/design/SYNC.md): the store sends the records that were edited here and takes those written
   elsewhere, in one call. The server is that of record-server.test-helper.js. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = value => JSON.parse(JSON.stringify(value))
const workout = (id, d = '2026-12-01') => ({ id, d, start: 1, entries: [] })

const signedIn = S => useStore.setState({ S, user: { id: 'user-1' }, ready: true, config: { records: true } })

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, config: null })
})

describe('per-record sync', () => {
  it('the first sync takes the server\'s records, and leaves there only what this device alone has', async () => {
    const server = recordServer(api, { workouts: [workout('w1')], restSec: 120 })
    signedIn({ ...clone(DEF), unit: 'kg', restSec: 60, workouts: [workout('w9', '2026-12-05')], active: { id: 'running' } })

    await useStore.getState().pullState()

    const S = useStore.getState().S
    expect(S.restSec).toBe(120)
    expect(S.workouts.map(w => w.id).sort()).toEqual(['w1', 'w9'])
    expect(S.active).toEqual({ id: 'running' })
    expect(server.sent().filter(c => c.at > 0)).toEqual([]) // as edited by nobody: it goes over nothing
    expect(server.doc()).toMatchObject({ restSec: 120, workouts: [workout('w1'), workout('w9', '2026-12-05')] })
    expect(api.mock.calls.some(([p]) => p === '/api/data')).toBe(false)
    expect(useStore.getState().sync.status).toBe('ok')
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })

  it('an edit goes out as one record with its time; the server\'s next change comes in', async () => {
    const server = recordServer(api, { workouts: [workout('w1')] })
    signedIn(clone(DEF))
    await useStore.getState().pullState()
    server.posts.length = 0

    useStore.getState().update(S => { S.restSec = 75 })
    expect(useStore.getState().unsyncedChanges().count).toBe(1)
    await useStore.getState().pushState()
    expect(server.sent()).toEqual([{ kind: 'setting', id: 'restSec', at: expect.any(Number), data: 75 }])

    // another device logs a workout and deletes w1
    server.write({ ...server.doc(), workouts: [workout('w2', '2026-12-02')] })
    await useStore.getState().pullState()
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w2'])
    expect(useStore.getState().S.restSec).toBe(75)
  })

  it('offline: the change stays owed and goes on the next try', async () => {
    const server = recordServer(api)
    signedIn(clone(DEF))
    await useStore.getState().pullState()
    useStore.getState().update(S => { S.workouts = [workout('w5')] })
    const real = api.getMockImplementation()
    api.mockImplementation(async () => { throw Object.assign(new Error('offline'), { status: undefined }) })
    await useStore.getState().pushState()
    expect(useStore.getState().sync.status).toBe('offline')
    api.mockImplementation(real)
    await useStore.getState().pushState()
    expect(server.recs.get('workout:w5')?.data).toEqual(workout('w5'))
    expect(useStore.getState().sync.status).toBe('ok')
  })
})
