// @vitest-environment happy-dom

/* Per-record sync (root docs/design/SYNC.md): with `records` in the server's config the store pulls and
   pushes records over /api/gym/sync instead of the document. A small fake server below keeps the
   records and writes every change it gets, the way src/packages/db does on its base version. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'

const clone = value => JSON.parse(JSON.stringify(value))
const workout = (id, d = '2026-12-01') => ({ id, d, start: 1, entries: [] })

function fakeServer(initial = []) {
  let seq = 0
  const recs = new Map()
  const put = r => { recs.set(r.kind + ':' + r.id, { ...r, seq: ++seq }) }
  for (const r of initial) put({ version: 1, ord: null, deleted: false, ...r })
  const posts = []
  api.mockImplementation(async (path, opts) => {
    if (path.startsWith('/api/gym/sync') && !opts) {
      const since = Number(new URL(path, 'http://x').searchParams.get('since'))
      const records = [...recs.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq).map(clone)
      return { records, cursor: seq, more: false }
    }
    if (path === '/api/gym/sync' && opts?.method === 'POST') {
      const { changes } = JSON.parse(opts.body)
      posts.push(changes)
      const results = changes.map(c => {
        const cur = recs.get(c.kind + ':' + c.id)
        const version = (cur?.version || 0) + 1
        put({ kind: c.kind, id: c.id, version, ord: c.ord ?? cur?.ord ?? null, deleted: !!c.deleted, data: c.deleted ? cur?.data ?? null : c.data })
        return { opId: c.opId, status: 'ok', version, seq }
      })
      return { results, cursor: seq }
    }
    throw new Error('unexpected ' + (opts?.method || 'GET') + ' ' + path)
  })
  return { recs, posts, put, next: () => ++seq }
}

const signedIn = S => useStore.setState({ S, user: { id: 'user-1' }, ready: true, config: { records: true } })

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, config: null })
})

describe('per-record sync', () => {
  it('the first pull takes the server\'s records, then sends only what this device alone has', async () => {
    const server = fakeServer([
      { kind: 'workout', id: 'w1', ord: 0, data: workout('w1') },
      { kind: 'setting', id: 'restSec', data: 120 },
    ])
    signedIn({ ...clone(DEF), unit: 'kg', restSec: 60, workouts: [workout('w9', '2026-12-05')], active: { id: 'running' } })

    await useStore.getState().pullState()

    const S = useStore.getState().S
    expect(S.restSec).toBe(120)
    expect(S.workouts.map(w => w.id).sort()).toEqual(['w1', 'w9'])
    expect(S.active).toEqual({ id: 'running' })
    const sent = server.posts.flat()
    expect(sent.some(c => c.kind === 'workout' && c.id === 'w9' && c.baseVersion === 0)).toBe(true)
    expect(sent.some(c => c.id === 'w1' || c.id === 'restSec')).toBe(false)
    expect(api.mock.calls.some(([p]) => p === '/api/data')).toBe(false)
    expect(useStore.getState().sync.status).toBe('ok')
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })

  it('an edit goes out as one change on the version last seen; the server\'s next change comes in', async () => {
    const server = fakeServer([{ kind: 'workout', id: 'w1', ord: 0, data: workout('w1') }])
    signedIn(clone(DEF))
    await useStore.getState().pullState()
    server.posts.length = 0

    useStore.getState().update(S => { S.restSec = 75 })
    expect(useStore.getState().unsyncedChanges().count).toBe(1)
    const before = server.recs.get('setting:restSec').version
    await useStore.getState().pushState()
    expect(server.posts.flat().map(c => [c.kind, c.id, c.baseVersion, c.data])).toEqual([['setting', 'restSec', before, 75]])

    // another device logs a workout and deletes w1
    server.put({ kind: 'workout', id: 'w2', version: 1, ord: 1, deleted: false, data: workout('w2', '2026-12-02') })
    server.put({ kind: 'workout', id: 'w1', version: 2, ord: 0, deleted: true, data: workout('w1') })
    await useStore.getState().pullState()
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w2'])
    expect(useStore.getState().S.restSec).toBe(75)
  })

  it('offline: the change stays owed and goes on the next try', async () => {
    const server = fakeServer()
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
