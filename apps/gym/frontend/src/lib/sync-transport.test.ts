// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Change } from './record-sync.ts'
import type * as Transport from './sync-transport.ts'

interface Sent {
  method: string
  path: string
  body: unknown
}
let sent: Sent[]
let answer: (path: string) => Response
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const page = { records: [], cursor: 7, more: false, now: 5 }
const change: Change = { opId: 'o1', kind: 'workout', id: 'w1', baseVersion: 0, at: 1, ord: null, data: { id: 'w1' } }
const results = { results: [{ opId: 'o1', status: 'ok', version: 1, seq: 8 }], cursor: 8, now: 5 }

let pullPage: typeof Transport.pullPage
let pushBatch: typeof Transport.pushBatch
beforeEach(async () => {
  sent = []
  vi.resetModules()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const u = new URL(url, 'http://x')
    const input = u.searchParams.get('input')
    sent.push({
      method: init?.method ?? 'GET',
      path: u.pathname + (input ? '' : u.search),
      body: input ? JSON.parse(input) : init?.body ? JSON.parse(init.body as string) : null
    })
    return Promise.resolve(answer(u.pathname))
  })
  ;({ pullPage, pushBatch } = await import('./sync-transport.ts'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the sync over tRPC', () => {
  it('pulls and pushes, each in a request of its own', async () => {
    answer = path => json(200, { result: { data: path.endsWith('pull') ? page : results } })
    const [pulled, pushed] = await Promise.all([pullPage(3), pushBatch([change])])
    expect(pulled).toEqual(page)
    expect(pushed).toEqual(results)
    expect(sent).toEqual([
      { method: 'GET', path: '/api/trpc/sync.pull', body: { since: 3 } },
      { method: 'POST', path: '/api/trpc/sync.push', body: { changes: [change] } }
    ])
  })

  it('fails with the status the engine reads, and does not try REST after a refusal', async () => {
    for (const status of [401, 413, 503]) {
      answer = () => json(status, { error: { message: 'no', code: 1, data: { httpStatus: status, appCode: null } } })
      await expect(pushBatch([change])).rejects.toMatchObject({ status, message: 'no' })
    }
    expect(sent.map(s => s.path)).toEqual(Array(3).fill('/api/trpc/sync.push'))
  })

  it('no answer at all has no status, so the device says it is offline', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
    const e: unknown = await pullPage(0).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect((e as { status?: number }).status).toBeUndefined()
  })

  it('asks a server from before tRPC over REST, and tRPC again after a while', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    answer = path => (path.startsWith('/api/trpc') ? json(404, { error: 'not found' }) : json(200, page))
    expect(await pullPage(3)).toEqual(page)
    await pullPage(4)
    await pushBatch([change])
    expect(sent.map(s => `${s.method} ${s.path}`)).toEqual([
      'GET /api/trpc/sync.pull',
      'GET /api/gym/sync?since=3',
      'GET /api/gym/sync?since=4',
      'POST /api/gym/sync'
    ])
    vi.setSystemTime(Date.now() + 11 * 60_000)
    answer = () => json(200, { result: { data: page } })
    sent = []
    await pullPage(5)
    expect(sent.map(s => s.path)).toEqual(['/api/trpc/sync.pull'])
  })
})
