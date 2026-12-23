// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Edit } from './edit-list.ts'
import { clockOffset } from './sync-transport.ts'
import type * as Transport from './sync-transport.ts'

interface Sent {
  method: string
  path: string
  body: unknown
}
let sent: Sent[]
let answer: (path: string) => Response
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const said = { records: [], cursor: 7, more: false, now: 5 }
const edit: Edit = { kind: 'workout', id: 'w1', at: 1, data: { id: 'w1' } }
const asked = { unit: 'kg' as const, since: 3, edits: [edit] }

let exchange: typeof Transport.exchange
let askForUnit: typeof Transport.askForUnit
beforeEach(async () => {
  sent = []
  vi.resetModules()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const u = new URL(url, 'http://x')
    sent.push({
      method: init?.method ?? 'GET',
      path: u.pathname,
      body: init?.body ? JSON.parse(init.body as string) : null
    })
    return Promise.resolve(answer(u.pathname))
  })
  ;({ exchange, askForUnit } = await import('./sync-transport.ts'))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the sync over tRPC', () => {
  it('syncs and switches the unit, each in a request of its own', async () => {
    answer = () => json(200, { result: { data: said } })
    const [synced] = await Promise.all([
      exchange({ ...asked, start: 'a', read: 6 }),
      askForUnit({ unit: 'lb', convert: true }, { start: 'a', read: 6 })
    ])
    expect(synced).toEqual(said)
    expect(sent).toEqual([
      { method: 'POST', path: '/api/trpc/sync.exchange', body: { ...asked, start: 'a', read: 6 } },
      { method: 'POST', path: '/api/trpc/sync.switchUnit', body: { unit: 'lb', convert: true, start: 'a', read: 6 } }
    ])
  })

  it('says nothing of what it heard before it heard anything', async () => {
    answer = () => json(200, { result: { data: said } })
    await exchange({ ...asked, start: null, read: 0 })
    expect(sent[0]?.body).toEqual(asked)
  })

  it('fails with the status the engine reads, and asks once', async () => {
    for (const status of [401, 413, 503]) {
      answer = () => json(status, { error: { message: 'no', code: 1, data: { httpStatus: status, appCode: null } } })
      await expect(exchange(asked)).rejects.toMatchObject({ status, message: 'no' })
    }
    expect(sent.map(s => s.path)).toEqual(Array(3).fill('/api/trpc/sync.exchange'))
  })

  it('no answer at all has no status, so the device says it is offline', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
    const e: unknown = await exchange(asked).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect((e as { status?: number }).status).toBeUndefined()
  })
})

// A conflict goes to the later edit, so a phone stamps its edits on the server's clock (#92).
describe('clockOffset', () => {
  it("is the server's clock minus this device's, at the middle of the round trip", () => {
    expect(clockOffset(10_000, 1_000, 1_200)).toBe(8_900) // device 8.9 s behind
    expect(clockOffset(1_000, 3_600_000, 3_600_400)).toBe(-3_599_200) // device an hour ahead
  })
  it('is null for an answer without a clock, a clock that is not one, or one put back meanwhile', () => {
    expect(clockOffset(undefined, 1, 2)).toBeNull()
    expect(clockOffset('5', 1, 2)).toBeNull()
    expect(clockOffset(Number.NaN, 1, 2)).toBeNull()
    expect(clockOffset(5, 20_000, 1_000)).toBeNull()
  })
  it('stays what it was after a round trip too slow to tell, unless that cannot be right', () => {
    expect(clockOffset(15_000, 0, 20_000, 700)).toBe(700)
    expect(clockOffset(86_415_000, 0, 20_000, 700)).toBe(86_405_000)
  })
})
