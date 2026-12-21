import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as HealthUpload from './health-upload.ts'

// #412: everything in Health Connect, to the server, a page at a time. The native side
// (HealthConnectPlugin.java, one record type: HeartRate, and Steps where it matters) and the server
// (packages/db/health.ts, whose rules on cursors this one keeps) are played in memory.
interface Rec {
  id: string
  type: string
  origin: string
  start: number
  modified: number
  data: Record<string, unknown>
}
type Upload = {
  source: string
  stream: string
  from: string | null
  to: string
  records: Rec[]
  deleted: string[]
}
type Log = { up?: Rec; del?: string }
interface World {
  files: Map<string, string>
  hc: Record<string, Rec[]>
  log: Record<string, Log[]>
  calls: unknown[][]
  types: string[]
  history: boolean
  fail: null | ((name: string, o: Ask) => void)
  server: {
    cursors: Record<string, string>
    rows: Map<string, { rec: Rec; gone: boolean }>
    uploads: Upload[]
    asked: number
  }
  refuse: null | ((u: Upload) => void)
  after: null | ((u: Upload) => void)
  visible: boolean
  expired: boolean
  skipped: number
}
/** What the app hands the native side. */
interface Ask {
  type: string
  size: number
  page?: string
  token: string
  from: string
}
const h = vi.hoisted(
  (): World => ({
    files: new Map(),
    hc: {},
    log: {},
    calls: [],
    types: ['HeartRate'],
    history: true,
    fail: null,
    server: { cursors: {}, rows: new Map(), uploads: [], asked: 0 },
    refuse: null,
    after: null,
    visible: true,
    expired: false,
    skipped: 0
  })
)
const refused = (status?: number, code?: string) => Object.assign(new Error('no'), { status, code })

vi.mock('./mobile.ts', () => ({
  MOBILE: true,
  isAndroid: async () => true,
  readJsonFile: async (n: string) => JSON.parse(h.files.get(n) ?? 'null') as unknown,
  writeJsonFile: async (n: string, v: unknown) => void h.files.set(n, JSON.stringify(v))
}))
vi.mock('./health-sync.ts', () => {
  const call = (name: string, fn: (o: Ask) => unknown) => async (o: Ask) => {
    h.calls.push([name, o])
    h.fail?.(name, o)
    return fn(o)
  }
  const newest = (type: string) => (h.hc[type] ?? []).toSorted((a, b) => b.start - a.start)
  const HC = {
    requestPermissions: call('requestPermissions', () => ({})),
    exportTypes: call('exportTypes', () => ({ types: h.types, history: h.history, historyKnown: true })),
    exportToken: call('exportToken', o => ({ token: String((h.log[o.type] ?? []).length) })),
    exportPage: call('exportPage', o => {
      const from = Number(o.page ?? 0)
      const list = newest(o.type)
      const end = from + o.size
      return {
        records: list.slice(from, end),
        skipped: h.skipped,
        page: end < list.length ? String(end) : null,
        ...day(o.type)
      }
    }),
    // Two changes at a time.
    exportChanges: call('exportChanges', o => {
      if (h.expired) return { expired: true }
      const log = h.log[o.type] ?? []
      const from = Number(o.token)
      const part = log.slice(from, from + 2)
      return {
        expired: false,
        skipped: 0,
        records: part.flatMap(l => (l.up ? [l.up] : [])),
        deleted: part.flatMap(l => (l.del ? [l.del] : [])),
        token: String(from + part.length),
        more: from + 2 < log.length,
        ...(part.length ? day(o.type) : {})
      }
    }),
    exportSteps: call('exportSteps', o => ({
      records: [rec('steps-daily:' + o.from, 0, 'StepsDaily')],
      deleted: ['steps-daily:none'],
      next: o.from === '2026-05-01' ? '2026-08-09' : null
    }))
  }
  const day = (type: string) => (type === 'Steps' ? { oldestDay: '2026-05-01' } : {})
  return { plugin: async () => ({ HC }) }
})
vi.mock('./trpc.ts', () => ({
  trpcClient: {
    health: {
      cursors: {
        query: async () => {
          h.server.asked++
          return { ...h.server.cursors }
        }
      },
      upload: {
        mutate: async (u: Upload) => {
          h.refuse?.(u)
          const at = h.server.cursors[u.stream] ?? null
          if (at !== u.from) return { applied: false, cursor: at }
          for (const r of u.records) h.server.rows.set(r.id, { rec: r, gone: false })
          for (const id of u.deleted) {
            const row = h.server.rows.get(id)
            if (row) row.gone = true
          }
          h.server.cursors[u.stream] = u.to
          h.server.uploads.push(structuredClone(u))
          h.after?.(u)
          return { applied: true, cursor: u.to }
        }
      }
    }
  }
}))

const T = Date.UTC(2026, 4, 3)
const rec = (
  id: string,
  n = 0,
  type = 'HeartRate',
  data: Record<string, unknown> = { samples: [[T + n, 60]] }
): Rec => ({
  id,
  type,
  origin: 'com.example.watch',
  start: T + n * 60_000,
  modified: T,
  data
})
const many = (n: number) => Array.from({ length: n }, (_, i) => rec('r' + i, i))
const sent = () => h.server.uploads.flatMap(u => u.records.map(r => r.id))
const file = () => JSON.parse(h.files.get('forklift-health-upload.json') ?? 'null') as Record<string, unknown> | null

let hu: typeof HealthUpload
let user: { id: string } | null
let S: Record<string, unknown>
// A start of the app: the module's memory gone, the phone's file and the server as they were.
async function start() {
  vi.resetModules()
  hu = await import('./health-upload.ts')
  hu.initHealthUpload(() => ({ S: S as never, user }))
  await hu.loadUpload()
}
const on = async () => {
  const r = await hu.enableUpload()
  await hu.uploadHealth()
  return r
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  vi.stubGlobal('document', {
    get visibilityState() {
      return h.visible ? 'visible' : 'hidden'
    },
    addEventListener: () => {}
  })
  Object.assign(h, {
    hc: {},
    log: {},
    calls: [],
    types: ['HeartRate'],
    history: true,
    fail: null,
    refuse: null,
    after: null
  })
  Object.assign(h, { visible: true, expired: false, skipped: 0 })
  h.files.clear()
  h.server = { cursors: {}, rows: new Map(), uploads: [], asked: 0 }
  user = { id: 'u1' }
  S = {}
  await start()
})

describe('off (the default)', () => {
  it('asks Health Connect and the server for nothing', async () => {
    h.hc.HeartRate = many(3)
    await hu.uploadHealth()
    vi.advanceTimersByTime(10_000)
    await hu.uploadHealth()
    expect(h.calls).toEqual([])
    expect(h.server.asked).toBe(0)
    expect(file()).toBeNull()
  })
  it('stays off when nothing was allowed, or nobody is signed in', async () => {
    h.types = []
    expect(await hu.enableUpload()).toEqual({ ok: false, reason: 'denied' })
    user = null
    h.calls = []
    expect(await hu.enableUpload()).toEqual({ ok: false, reason: 'signed-out' })
    expect(h.calls).toEqual([])
    expect(file()).toBeNull()
  })
})

describe('the first upload', () => {
  it('asks for everything with the history, and sends it page by page, newest first', async () => {
    h.hc.HeartRate = many(700)
    expect(await on()).toEqual({ ok: true, reason: null })
    expect(h.calls[0]).toEqual(['requestPermissions', { read: ['all', 'history'], write: [] }])
    expect(h.server.rows.size).toBe(700)
    expect(sent()).toHaveLength(700)
    expect(sent()[0]).toBe('r699')
    expect(h.server.uploads.length).toBeGreaterThan(1)
    // The token is taken before the first page: a record saved while pages are read is in the changes.
    const names = h.calls.map(c => c[0])
    expect(names.indexOf('exportToken')).toBeLessThan(names.indexOf('exportPage'))
    expect(await hu.loadUpload()).toMatchObject({
      on: true,
      user: 'u1',
      sent: 700,
      refused: 0,
      error: null,
      sending: null
    })
  })

  it('keeps nothing of a record on the phone', async () => {
    h.hc.HeartRate = many(3)
    await on()
    expect(Object.keys(file() ?? {}).toSorted()).toEqual([
      'at',
      'error',
      'history',
      'on',
      'refused',
      'sent',
      'source',
      'user'
    ])
  })

  it('asks for smaller pages where records are big, and sends no call over the limits', async () => {
    const big = { samples: Array.from({ length: 6000 }, (_, i) => [T + i, 60]) } // ~110 kB
    h.hc.HeartRate = Array.from({ length: 150 }, (_, i) => rec('r' + i, i, 'HeartRate', big))
    await on()
    expect(h.server.rows.size).toBe(150)
    const sizes = h.calls.filter(c => c[0] === 'exportPage').map(c => (c[1] as { size: number }).size)
    expect(sizes[0]).toBe(100)
    expect(sizes[1]).toBeLessThanOrEqual(10)
    for (const u of h.server.uploads) {
      expect(u.records.length).toBeLessThanOrEqual(500)
      expect(JSON.stringify(u).length).toBeLessThan(2_500_000)
    }
  })

  it('goes on from the page the server has after a cut-off', async () => {
    h.hc.HeartRate = many(1500)
    h.refuse = () => {
      if (h.server.uploads.length === 2) throw refused()
    }
    await on()
    expect(await hu.loadUpload()).toMatchObject({ on: true, at: 0, error: null })
    const before = sent()
    expect(before.length).toBeGreaterThan(0)
    expect(before.length).toBeLessThan(1500)
    expect(file()).toMatchObject({ sent: before.length })
    h.refuse = null
    await start()
    await hu.uploadHealth()
    expect(sent().slice(0, before.length)).toEqual(before)
    expect(new Set(sent()).size).toBe(1500)
    expect(sent()).toHaveLength(1500)
  })

  it('takes a batch whose answer was lost as sent', async () => {
    h.hc.HeartRate = many(300)
    h.after = () => {
      if (h.server.uploads.length === 1) throw refused()
    }
    await on()
    await start()
    await hu.uploadHealth()
    expect(sent()).toHaveLength(300)
    expect(h.server.rows.size).toBe(300)
  })

  it('stops between two pages when the app leaves the screen, and goes on when it is back', async () => {
    h.hc.HeartRate = many(1500)
    h.after = () => {
      h.visible = false
    }
    await on()
    expect(h.server.uploads).toHaveLength(1)
    h.after = null
    h.visible = true
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(1500)
    expect(sent()).toHaveLength(1500)
  })

  it('goes over the history again once it may read all of it', async () => {
    h.history = false
    h.hc.HeartRate = many(5)
    await on()
    expect((await hu.loadUpload()).history).toBe(false)
    h.history = true
    h.hc.HeartRate = many(9)
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(9)
    h.server.uploads = []
    await hu.uploadHealth()
    expect(h.server.uploads).toEqual([])
  })
})

describe('afterwards', () => {
  it('sends nothing when nothing changed', async () => {
    h.hc.HeartRate = many(20)
    await on()
    h.server.uploads = []
    h.calls = []
    await start()
    await hu.uploadHealth()
    expect(h.server.uploads).toEqual([])
    expect(h.calls.map(c => c[0])).toEqual(['exportTypes', 'exportChanges'])
  })

  it('sends what is new, changed and deleted, and nothing else', async () => {
    h.hc.HeartRate = many(20)
    await on()
    h.server.uploads = []
    h.log.HeartRate = [
      { up: { ...rec('r3', 3), data: { samples: [[T, 99]] } } },
      { del: 'r4' },
      { up: rec('new', 50) },
      { del: 'r5' },
      { del: 'gone-before-it-was-sent' }
    ]
    await start()
    await hu.uploadHealth()
    expect(sent()).toEqual(['r3', 'new'])
    expect(h.server.uploads.flatMap(u => u.deleted)).toEqual(['r4', 'r5', 'gone-before-it-was-sent'])
    expect(h.server.rows.get('r3')?.rec.data).toEqual({ samples: [[T, 99]] })
    expect(
      [...h.server.rows]
        .filter(([, r]) => r.gone)
        .map(([id]) => id)
        .toSorted()
    ).toEqual(['r4', 'r5'])
  })

  it('reads the history again when the token ran out', async () => {
    h.hc.HeartRate = many(5)
    await on()
    h.expired = true
    h.hc.HeartRate = many(7)
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(7)
  })

  it('reads the history again after four weeks, whatever the token still answers', async () => {
    h.hc.HeartRate = many(5)
    await on()
    h.hc.HeartRate = many(7)
    h.calls = []
    const at = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 29 * 24 * 3600e3)
    await hu.uploadHealth()
    at.mockRestore()
    expect(h.calls.map(c => c[0])).toEqual(['exportTypes', 'exportToken', 'exportPage'])
    expect(h.server.rows.size).toBe(7)
  })

  it('keeps the age of a token whose changes were cut off halfway', async () => {
    h.hc.HeartRate = many(5)
    await on()
    h.log.HeartRate = Array.from({ length: 6 }, (_, i) => ({ up: rec(`new${i}`, 50 + i) }))
    const t0 = Date.now()
    const at = vi.spyOn(Date, 'now').mockReturnValue(t0 + 27 * 24 * 3600e3)
    h.after = () => {
      h.visible = false
    }
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(7)
    Object.assign(h, { after: null, visible: true, calls: [] })
    at.mockReturnValue(t0 + 40 * 24 * 3600e3)
    await hu.uploadHealth()
    at.mockRestore()
    expect(h.calls.map(c => c[0])).toEqual(['exportTypes', 'exportToken', 'exportPage'])
  })

  it('does not take a refused token of today for one that ran out', async () => {
    h.hc.HeartRate = many(5)
    await on()
    h.calls = []
    h.fail = name => {
      if (name === 'exportChanges') throw refused(undefined, 'argument')
    }
    await hu.uploadHealth()
    expect(h.calls.map(c => c[0])).not.toContain('exportPage')
    expect((await hu.loadUpload()).error).toBe('failed')
  })

  it('adds up the days of changed steps again, as far as it takes', async () => {
    h.types = ['Steps']
    h.hc.Steps = [rec('s1', 1, 'Steps', { count: 10 })]
    await on()
    const days = () => h.calls.filter(c => c[0] === 'exportSteps').map(c => (c[1] as { from: string }).from)
    expect(days()).toEqual(['2026-05-01', '2026-08-09'])
    expect(h.server.uploads.at(-1)).toMatchObject({ stream: 'Steps', deleted: ['steps-daily:none'] })
    h.calls = []
    await hu.uploadHealth()
    expect(days()).toEqual([])
    h.log.Steps = [{ del: 's1' }]
    await hu.uploadHealth()
    expect(days()).toEqual(['2026-05-01', '2026-08-09'])
  })
})

describe('off again, and other accounts', () => {
  it('sends nothing after it is turned off, in the middle of an upload too', async () => {
    h.hc.HeartRate = many(1500)
    let off: Promise<unknown> | null = null
    h.after = () => {
      off ??= hu.disableUpload()
    }
    await on()
    await Promise.resolve(off)
    expect(h.server.uploads).toHaveLength(1)
    expect(file()).toMatchObject({ on: false })
    await start()
    await hu.uploadHealth()
    expect(h.server.uploads).toHaveLength(1)
    // What was sent stays, and turned on again it goes on from there.
    h.after = null
    await on()
    expect(sent()).toHaveLength(1500)
  })

  it('is off for another account, and signed out', async () => {
    h.hc.HeartRate = many(3)
    await on()
    h.log.HeartRate = [{ up: rec('new', 9) }]
    h.server.uploads = []
    for (const who of [{ id: 'u2' }, null]) {
      user = who
      expect(hu.uploadOn(await hu.loadUpload(), user)).toBe(false)
      await hu.uploadHealth()
    }
    expect(h.server.uploads).toEqual([])
    user = { id: 'u1' }
    await hu.uploadHealth()
    expect(sent()).toEqual(['new'])
  })

  it('does not send a page read before the sign-out', async () => {
    h.hc.HeartRate = many(3)
    h.fail = name => {
      if (name === 'exportPage') user = null
    }
    await on()
    expect(h.server.uploads).toEqual([])
  })
})

describe('failures', () => {
  it('leaves out the one record the server refuses, and says so', async () => {
    h.hc.HeartRate = many(40)
    h.refuse = u => {
      if (u.records.some(r => r.id === 'r7')) throw refused(400)
    }
    await on()
    expect(h.server.rows.size).toBe(39)
    expect(await hu.loadUpload()).toMatchObject({ sent: 39, refused: 1, error: null })
  })

  it('does not go past the data when the server refuses everything', async () => {
    h.hc.HeartRate = many(40)
    h.refuse = u => {
      if (u.records.length) throw refused(400)
    }
    await on()
    expect(await hu.loadUpload()).toMatchObject({ sent: 0, refused: 0, error: 'server' })
    h.refuse = null
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(40)
  })

  it('starts over once when a page is refused, not for ever', async () => {
    h.hc.HeartRate = many(900)
    h.fail = (name, o) => {
      if (name === 'exportPage' && o.page) throw refused(undefined, 'argument')
    }
    await on()
    // `on` makes two passes: newest, refused, newest, refused; then the page kept, refused.
    expect(h.calls.filter(c => c[0] === 'exportPage')).toHaveLength(5)
    expect(await hu.loadUpload()).toMatchObject({ error: 'failed', at: 0 })
    h.fail = null
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(900)
  })

  it('tries a small page when a big one fails, and counts what could not be read', async () => {
    h.hc.HeartRate = many(30)
    h.skipped = 1
    let failed = 0
    h.fail = (name, o) => {
      if (name === 'exportPage' && o.size === 100 && !failed++) throw refused(undefined, 'failed')
    }
    await on()
    expect(h.calls.filter(c => c[0] === 'exportPage').map(c => (c[1] as Ask).size)).toEqual([100, 10, 500])
    expect(await hu.loadUpload()).toMatchObject({ sent: 30, refused: 2, error: null })
  })

  it('leaves a type where it is when the server takes none of a page', async () => {
    h.types = ['Vo2Max', 'Weight']
    h.hc = {
      Vo2Max: Array.from({ length: 12 }, (_, i) => rec(`v${i}`, i, 'Vo2Max')),
      Weight: Array.from({ length: 5 }, (_, i) => rec(`w${i}`, i, 'Weight'))
    }
    h.refuse = u => {
      if (u.records.some(r => r.type === 'Vo2Max' || r.id === 'w2')) throw refused(400)
    }
    await on()
    // One bad record costs its type that one, also after a type that lost all of its own.
    expect(sent().toSorted()).toEqual(['w0', 'w1', 'w3', 'w4'])
    expect(await hu.loadUpload()).toMatchObject({ error: 'server', refused: 1, at: 0 })
    h.refuse = null
    await hu.uploadHealth()
    expect(sent().filter(id => id.startsWith('v'))).toHaveLength(12)
  })

  it('goes on with the other types when the server takes nothing of one', async () => {
    h.types = ['Vo2Max', 'Weight']
    h.hc = { Weight: [rec('w', 1, 'Weight')] }
    h.refuse = u => {
      if (u.stream === 'Vo2Max') throw refused(400)
    }
    await on()
    expect(sent()).toEqual(['w'])
    expect(await hu.loadUpload()).toMatchObject({ error: 'server', at: 0 })
  })

  it('names an older server, and is quiet about no connection', async () => {
    h.hc.HeartRate = many(2)
    for (const [e, error] of [
      [refused(404), 'server-old'],
      [refused(503, 'app-old'), 'app-old'],
      [refused(503, 'server-old'), 'server-old'],
      [refused(500), 'server'],
      [refused(401), null],
      [refused(), null]
    ] as const) {
      h.refuse = () => {
        throw e
      }
      await on()
      expect((await hu.loadUpload()).error).toBe(error)
    }
  })

  it('goes on with the other types when Health Connect keeps one back', async () => {
    h.types = ['HeartRate', 'Weight']
    h.hc = { HeartRate: many(2), Weight: [rec('w', 1, 'Weight')] }
    h.fail = (name, o) => {
      if (name === 'exportPage' && o.type === 'HeartRate') throw refused(undefined, 'failed')
    }
    await on()
    expect(sent()).toEqual(['w'])
    expect(await hu.loadUpload()).toMatchObject({ error: 'failed', at: 0 })
    h.fail = null
    await hu.uploadHealth()
    expect(h.server.rows.size).toBe(3)
    expect((await hu.loadUpload()).error).toBeNull()
  })

  it('says when every permission was taken away', async () => {
    h.hc.HeartRate = many(2)
    await on()
    h.types = []
    await hu.uploadHealth()
    expect(await hu.loadUpload()).toMatchObject({ on: true, error: 'permission' })
  })
})
