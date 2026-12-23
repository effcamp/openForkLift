// Our limits for the providers: never more requests than they allow, a short wait where that is enough, and a
// refusal that says what it is where it is not.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderThrottle } from '@/modules/sources/http'

const MINUTE = 60_000
let sent: number[]
beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 })
  sent = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    sent.push(Date.now())
    return new Response(JSON.stringify(url.includes('search') ? { products: [] } : { status: 0 }))
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const settled = (p: Promise<unknown>) => p.then(() => 'sent', (e: { kind?: string }) => e.kind)

describe('Open Food Facts (their API page: 15 product reads and 10 searches a minute per address)', () => {
  // each with a throttle of its own
  const adapter = async () => {
    vi.resetModules()
    const off = (await import('@/modules/sources/off')).offAdapter()
    return { read: () => settled(off.lookupBarcode?.('4006381333931') ?? Promise.reject(new Error('no lookup'))), search: () => settled(off.search?.('skyr') ?? Promise.reject(new Error('no search'))) }
  }
  const sentThen = (n: number) => [...Array.from({ length: n }, () => 'sent'), 'rate_limited']
  it('15 product reads go out in a minute, the next one is refused and not sent', async () => {
    const off = await adapter()
    const all = await Promise.all(Array.from({ length: 16 }, off.read))
    expect(all).toEqual(sentThen(15))
    expect(sent).toHaveLength(15)
  })
  it('10 searches, counted apart from the reads', async () => {
    const off = await adapter()
    await off.read()
    const all = await Promise.all(Array.from({ length: 11 }, off.search))
    expect(all).toEqual(sentThen(10))
    expect(sent).toHaveLength(11)
  })
})

describe('ProviderThrottle', () => {
  it('waits when its turn is seconds away', async () => {
    const t = new ProviderThrottle('X', 1, MINUTE)
    await t.take()
    vi.advanceTimersByTime(MINUTE - 3000)
    let went = false
    const next = t.take().then(() => (went = true))
    await vi.advanceTimersByTimeAsync(3000)
    expect(went).toBe(false) // a minute to the second is cut too fine
    await vi.advanceTimersByTimeAsync(1000)
    await next
    expect(went).toBe(true)
  })
  it('never lets more than the limit into any minute, however they come in', async () => {
    const t = new ProviderThrottle('X', 5, MINUTE)
    const went: number[] = []
    for (let i = 0; i < 400; i++) {
      t.take().then(() => went.push(Date.now()), () => {})
      await vi.advanceTimersByTimeAsync((i * 7919) % 2300)
    }
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(went.length).toBeGreaterThan(25)
    went.forEach((at, i) => expect((went[i + 5] ?? Infinity) - at).toBeGreaterThan(MINUTE))
  })
})
