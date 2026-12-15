// @vitest-environment happy-dom
/* TRIAL (#102): the same offline, undo, two-device and clock scenarios for both data layers: the
   app's store with its per-record sync ("store"), and the one on TanStack DB's offline outbox
   (lib/record-sync.db.ts, "db"). Both talk to the same stand-in server over the real client. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalStorageAdapter } from '@tanstack/offline-transactions'
import { joinProfile } from '../lib/profile-records.ts'
import type { Change, SyncedRecord } from '../lib/record-sync.ts'

type Doc = Record<string, any>
// Before the first write: happy-dom keeps the method a storage first used.
let full = false
const realSet = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')!.value as Storage['setItem']
Storage.prototype.setItem = function (k, v) {
  if (full) throw new DOMException('full', 'QuotaExceededError')
  realSet.call(this, k, v)
}
type Engine = 'store' | 'db'
const workout = (id: string, note = '') => ({ id, d: '2026-12-01', start: 1, entries: [], note })

/* The server: packages/db's rules (version, later `at` wins, an opId applied once). */
interface ServerState {
  mode: 'ok' | 'offline' | 'lost-answer' | number
  clock: number
  pushes: number
  applied: number
}
function makeServer() {
  let seq = 0
  const recs = new Map<string, SyncedRecord & { at: number }>()
  const ops = new Map<string, unknown>()
  // `clock`: the server's clock minus the real one.
  const s: ServerState = { mode: 'ok', clock: 0, pushes: 0, applied: 0 }
  const now = () => Date.now() + s.clock
  const api = {
    now,
    write(kind: string, id: string, data: unknown, at = now(), ord: number | null = 0, deleted = false) {
      const k = kind + ':' + id
      const version = (recs.get(k)?.version ?? 0) + 1
      recs.set(k, { kind: kind as never, id, version, seq: ++seq, ord, deleted, data, at })
      return { version, seq }
    },
    doc: () => joinProfile([...recs.values()].filter(r => !r.deleted)) as Doc,
    apply(c: Change) {
      const seen = ops.get(c.opId)
      if (seen) return seen
      const cur = recs.get(c.kind + ':' + c.id)
      const at = Math.min(c.at, now())
      let r: unknown
      if (!cur || cur.version === c.baseVersion || at >= cur.at) {
        s.applied++
        r = {
          opId: c.opId,
          status: 'ok',
          ...api.write(c.kind, c.id, c.deleted ? cur?.data : c.data, at, c.ord ?? null, !!c.deleted)
        }
      } else {
        const { at: _at, ...record } = cur
        r = { opId: c.opId, status: 'kept', record }
      }
      ops.set(c.opId, r)
      return r
    },
    async fetch(address: string, init?: RequestInit) {
      if (s.mode === 'offline') throw new TypeError('Failed to fetch')
      if (typeof s.mode === 'number') {
        const error = {
          message: 'refused ' + s.mode,
          code: -32000,
          data: { httpStatus: s.mode, appCode: null, extra: null, issues: null }
        }
        return new Response(JSON.stringify({ error }), { status: s.mode })
      }
      const url = new URL(address, 'http://localhost')
      let data: unknown
      if (init?.body) {
        s.pushes++
        data = {
          now: now(),
          results: (JSON.parse(init.body as string) as { changes: Change[] }).changes.map(api.apply),
          cursor: seq
        }
        if (s.mode === 'lost-answer') throw new TypeError('Failed to fetch')
      } else {
        const since = (JSON.parse(url.searchParams.get('input') ?? '{}') as { since?: number }).since ?? 0
        const records = [...recs.values()]
          .filter(r => r.seq > since)
          .sort((a, b) => a.seq - b.seq)
          .map(({ at: _at, ...r }) => r)
        data = { now: now(), records, cursor: seq, more: false }
      }
      return new Response(JSON.stringify({ result: { data } }))
    }
  }
  return Object.assign(s, api)
}
type Server = ReturnType<typeof makeServer>

interface Device {
  edit(f: (S: Doc) => void): void
  /** Everything the app does when it may reach the server: push, then pull. */
  sync(): Promise<void>
  doc(): Doc
  pending(): number | Promise<number>
  /** The app killed and started again on the same storage, after `ms`. */
  restart(): Promise<Device>
  /** A second tab on the same storage. */
  tab(): Promise<Device>
  close(): void
}

// An account a test: the tabs of earlier tests still listen on the same window.
let uid = ''
async function storeDevice(): Promise<Device> {
  vi.resetModules()
  // What it loads from storage is its own: the copy, and what it last agreed with the server.
  const { useStore } = await import('./useStore.ts')
  useStore.setState({ user: { id: uid } as never, ready: true, config: { records: true } as never })
  const st = useStore.getState
  return {
    // The browser tells the other tabs of a write; happy-dom does not.
    edit: f => {
      st().update(f as never)
      const key = 'gym_state_wid'
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }))
    },
    sync: async () => {
      await st().pushState()
      await st().pullState()
    },
    doc: () => st().S as never,
    pending: () => st().unsyncedChanges().count ?? 0,
    restart: storeDevice,
    tab: storeDevice,
    close: () => useStore.setState({ user: null })
  }
}

// One tab leads at a time, as Web Locks (ifAvailable) does; happy-dom has none.
let leader: object | null = null
const election = () => {
  const me = {}
  return {
    requestLeadership: () => Promise.resolve(leader === null ? ((leader = me), true) : false),
    releaseLeadership: () => void (leader === me && (leader = null)),
    isLeader: () => leader === me,
    onLeadershipChange: () => () => {}
  }
}
async function dbDevice(): Promise<Device> {
  vi.resetModules()
  const { DbSync } = await import('../lib/record-sync.db.ts')
  let online = () => {}
  const e = election()
  const d = new DbSync({
    key: 'db_records',
    storage: new LocalStorageAdapter(),
    leaderElection: e,
    onlineDetector: {
      subscribe: f => ((online = f), () => {}),
      notifyOnline: () => online(),
      isOnline: () => true,
      dispose: () => {}
    }
  })
  await d.ready()
  return {
    edit: f => void d.edit(f).catch(() => {}),
    sync: async () => {
      await tick()
      online()
      for (let i = 0; i < 400 && d.pending() > 0; i++) await tick(1)
      await d.pull().catch(() => {})
    },
    doc: () => d.doc() as Doc,
    pending: () => d.pending(),
    restart: async () => {
      e.releaseLeadership()
      d.dispose()
      return dbDevice()
    },
    tab: dbDevice,
    close: () => {
      e.releaseLeadership()
      d.dispose()
    }
  }
}
const tick = (ms = 5) => new Promise<void>(r => setTimeout(r, ms))
const notes = (S: Doc) => Object.fromEntries((S.workouts as Doc[]).map(w => [w.id, w.note]))

describe.each<[Engine, () => Promise<Device>]>([
  ['store', storeDevice],
  ['db', dbDevice]
])('%s', (engine, start) => {
  let server: Server
  let d: Device
  beforeEach(async () => {
    localStorage.clear()
    leader = null
    full = false
    uid = 'u' + Math.random()
    localStorage.setItem('gym_owner', uid)
    server = makeServer()
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => server.fetch(u, i))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    server.write('workout', 'a', workout('a'), 0)
    server.write('workout', 'b', workout('b'), 0, 1)
    d = await start()
    await d.sync()
    server.pushes = server.applied = 0
  })
  afterEach(() => {
    d.close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  // What DB's outbox gets wrong as it ships; each passes on the store.
  const brokenOnDb = engine === 'db' ? it.fails : it
  const note = (id: string, text: string) => (S: Doc) =>
    void ((S.workouts as Doc[]).find(w => w.id === id)!.note = text)

  it('an edit is there the moment it returns, and so is its undo', () => {
    d.edit(note('a', 'x'))
    expect(notes(d.doc()).a).toBe('x')
    d.edit(note('a', ''))
    expect(notes(d.doc()).a).toBe('')
  })

  it('offline, killed, started again, back online: every edit arrives, once', async () => {
    server.mode = 'offline'
    d.edit(S => void S.workouts.push(workout('c', 'new')))
    d.edit(note('a', 'edited'))
    d.edit(S => void (S.workouts = S.workouts.filter((w: Doc) => w.id !== 'b')))
    await tick(20)
    d = await d.restart()
    expect(notes(d.doc())).toEqual({ a: 'edited', c: 'new' })
    server.mode = 'ok'
    await d.sync()
    expect(notes(server.doc())).toEqual({ a: 'edited', c: 'new' })
    expect(notes(d.doc())).toEqual({ a: 'edited', c: 'new' })
    expect(await d.pending()).toBe(0)
    const applied = server.applied
    d = await d.restart()
    await d.sync()
    expect(server.applied).toBe(applied)
  })

  brokenOnDb('killed in the same turn as the edit: the edit is kept', async () => {
    server.mode = 'offline'
    d.edit(note('a', 'just now'))
    const disk = { ...localStorage } as Record<string, string>
    const next = await d.restart()
    next.close()
    localStorage.clear()
    for (const [k, v] of Object.entries(disk)) localStorage.setItem(k, v)
    d = await start()
    expect(notes(d.doc()).a).toBe('just now')
  })

  it('an answer lost on the way: the change is not applied twice', async () => {
    server.mode = 'lost-answer'
    d.edit(note('a', 'once'))
    await tick(20)
    if (engine === 'store') await d.sync()
    server.mode = 'ok'
    await d.sync()
    expect(server.applied).toBe(1)
    expect(notes(d.doc()).a).toBe('once')
    expect(await d.pending()).toBe(0)
  })

  it('two devices edit one record: the later edit wins on both', async () => {
    server.mode = 'offline'
    d.edit(note('a', 'mine, earlier'))
    await tick(10)
    server.write('workout', 'a', workout('a', 'theirs, later'))
    server.mode = 'ok'
    await d.sync()
    expect(notes(server.doc()).a).toBe('theirs, later')
    expect(notes(d.doc()).a).toBe('theirs, later')

    server.mode = 'offline'
    server.write('workout', 'b', workout('b', 'theirs, earlier'), server.now(), 1)
    await tick(10)
    d.edit(note('b', 'mine, later'))
    server.mode = 'ok'
    await d.sync()
    expect(notes(server.doc()).b).toBe('mine, later')
    expect(notes(d.doc()).b).toBe('mine, later')
  })

  it('a device clock an hour ahead does not win over a later edit, also after a restart', async () => {
    server.clock = -3_600_000
    await d.sync()
    d.edit(note('b', 'measures the clock'))
    await d.sync()
    server.mode = 'offline'
    d = await d.restart()
    d.edit(note('a', 'mine, earlier'))
    await tick(60)
    server.write('workout', 'a', workout('a', 'theirs, later'))
    await tick(10)
    server.mode = 'ok'
    await d.sync()
    expect(notes(server.doc()).a).toBe('theirs, later')
  })

  it('a pull while an edit waits keeps the edit on screen and takes the rest', async () => {
    server.mode = 500
    d.edit(note('a', 'mine'))
    await tick(20)
    server.write('workout', 'z', workout('z', 'theirs'), server.now(), 5)
    server.mode = 'ok'
    await d.sync()
    expect(notes(d.doc())).toMatchObject({ a: 'mine', z: 'theirs' })
  })

  it('a session that ended (401) keeps the edit, and it goes once signed in again', async () => {
    server.mode = 401
    d.edit(note('a', 'kept'))
    await tick(20)
    if (engine === 'store') await d.sync()
    expect(notes(d.doc()).a).toBe('kept')
    server.mode = 'ok'
    await d.sync()
    expect(notes(server.doc()).a).toBe('kept')
  })

  it('30 offline edits of one note', async () => {
    server.mode = 'offline'
    for (let i = 1; i <= 30; i++) {
      d.edit(note('a', 'x'.repeat(i)))
      await tick(1)
    }
    server.mode = 'ok'
    server.pushes = 0
    await d.sync()
    expect(notes(server.doc()).a).toBe('x'.repeat(30))
    console.info(`[${engine}] 30 offline edits of one note: ${server.pushes} requests`)
  })

  brokenOnDb('two tabs, offline: an edit in the second tab outlives a reload of it', async () => {
    server.mode = 'offline'
    const second = await d.tab()
    second.edit(note('a', 'from tab two'))
    await tick(20)
    const again = await second.restart()
    server.mode = 'ok'
    await again.sync()
    await d.sync()
    again.close()
    expect(notes(server.doc()).a).toBe('from tab two')
  })

  brokenOnDb('storage full: the edit stays on screen and still goes to the server', async () => {
    full = true
    d.edit(note('a', 'no room'))
    await tick(30)
    expect(notes(d.doc()).a).toBe('no room')
    if (engine === 'store') await d.sync()
    await tick(30)
    full = false
    expect(notes(server.doc()).a).toBe('no room')
  })
})
