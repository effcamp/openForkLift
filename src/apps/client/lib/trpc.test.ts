// @vitest-environment happy-dom
// The tRPC client's way out (lib/trpc.ts over lib/api.ts trpcFetch): where requests go, what they
// carry, what is batched, and that its errors have the status and code the store switches on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccessHeaders, setRemoteAuth, type ApiError } from './api.ts'
import { CONTRACT } from '@forklift/contract/breaking'
import { trpcClient } from './trpc.ts'

interface Sent {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}
let sent: Sent[] = []
let answer: (s: Sent) => Response | Promise<Response>
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
const ok = (data: unknown) => ({ result: { data } })
const refused = (httpStatus: number, message: string, appCode: string | null = null, extra: unknown = null) => ({
  error: { message, code: -32000, data: { code: 'X', httpStatus, appCode, extra, issues: null } }
})
const failed = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p
  } catch (e) {
    return e as ApiError
  }
  throw new Error('it did not fail')
}

beforeEach(() => {
  sent = []
  answer = () => reply(200, [ok({})])
  vi.stubGlobal(
    'fetch',
    vi.fn<(url: string, init: Sent['init']) => Promise<Response>>(async (url: string, init: Sent['init']) => {
      const s = { url, init }
      sent.push(s)
      return answer(s)
    })
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  setRemoteAuth('', null)
  setAccessHeaders({}, '')
})

const ASKED = { unit: 'kg' as const, since: 0, edits: [] }

describe('what a call sends', () => {
  it('batches calls made together into one request', async () => {
    answer = () => reply(200, [ok({ sessions: [] }), ok({ signins: [] })])
    const [a, b] = await Promise.all([trpcClient.account.sessions.query(), trpcClient.account.signins.query()])
    expect(sent.length).toBe(1)
    expect(sent[0]?.url).toContain('/api/trpc/account.sessions,account.signins?batch=1')
    expect([a, b]).toEqual([{ sessions: [] }, { signins: [] }])
  })

  it('sends an `alone` call by itself, gzipped when asked', async () => {
    answer = s =>
      s.url.includes('sync.exchange') ? reply(200, ok({ records: [] })) : reply(200, [ok({ sessions: [] })])
    await Promise.all([
      trpcClient.account.sessions.query(),
      trpcClient.sync.exchange.mutate(ASKED, { context: { alone: true, gzip: true } })
    ])
    const sync = sent.find(s => s.url.includes('sync.exchange'))
    expect(sent.length).toBe(2)
    expect(sync?.url).toBe(`/api/trpc/sync.exchange?contract=${CONTRACT}`)
    expect(sync?.init.headers['Content-Encoding']).toBe('gzip')
    // tRPC and api.ts both name it; two values in one header are refused.
    expect(new Headers(sync?.init.headers).get('content-type')).toBe('application/json')
  })

  it('goes to the paired server with its token and the Access headers for that server', async () => {
    setRemoteAuth('https://gym.example.com', 'tok')
    setAccessHeaders({ 'CF-Access-Client-Id': 'id' }, 'https://gym.example.com')
    await trpcClient.auth.me.query()
    expect(sent[0]?.url).toMatch(/^https:\/\/gym\.example\.com\/api\/trpc\/auth\.me\?/)
    expect(sent[0]?.init.headers).toMatchObject({ Authorization: 'Bearer tok', 'CF-Access-Client-Id': 'id' })
  })
})

describe('how a call fails', () => {
  it('has the status, code and retryAfter of a refusal', async () => {
    answer = () => reply(503, [refused(503, 'records not ready', 'records-not-ready', { retryAfter: 2 })])
    const e = await failed(trpcClient.sync.exchange.mutate(ASKED))
    expect(e).toMatchObject({ message: 'records not ready', status: 503, code: 'records-not-ready', retryAfter: 2 })
  })

  it('of another contract, says which side has to be updated', async () => {
    for (const [theirs, code] of [
      [CONTRACT + 1, 'app-old'],
      [CONTRACT - 1, 'server-old']
    ] as const) {
      answer = () => reply(503, [refused(503, 'different versions', 'contract', { contract: theirs })])
      expect(await failed(trpcClient.sync.exchange.mutate(ASKED))).toMatchObject({ status: 503, code })
    }
  })

  it('a 401 is ForkLift’s own even when Cloudflare passed it on', async () => {
    answer = () => reply(401, [refused(401, 'not signed in')], { 'cf-ray': 'x' })
    const e = await failed(trpcClient.auth.me.query())
    expect([e.status, e.code]).toEqual([401, undefined])
  })

  it('one refusal in a batch leaves the others their answers', async () => {
    answer = () => reply(207, [refused(404, 'no such session'), ok({ signins: [] })])
    const [a, b] = await Promise.allSettled([trpcClient.account.sessions.query(), trpcClient.account.signins.query()])
    expect([a.status, b.status]).toEqual(['rejected', 'fulfilled'])
  })

  it('has no status when nothing answered', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    const e = await failed(trpcClient.auth.me.query())
    expect([e.status, e.code, e.message]).toEqual([undefined, undefined, 'Failed to fetch'])
  })

  it('has no status when the connection drops halfway through the answer', async () => {
    answer = () => Object.assign(reply(200, ''), { json: () => Promise.reject(new TypeError('network error')) })
    const e = await failed(trpcClient.auth.me.query())
    expect([e.status, e.message]).toEqual([undefined, 'network error'])
  })

  it('has the code `timeout` and no status when the server does not answer in time', async () => {
    vi.useFakeTimers()
    answer = () => new Promise<Response>(() => {})
    const p = failed(trpcClient.auth.me.query())
    await vi.advanceTimersByTimeAsync(20001)
    expect(await p).toMatchObject({ code: 'timeout', status: undefined })
  })

  it('tells a server from before tRPC, Cloudflare Access and a login page apart', async () => {
    answer = () => reply(404, { error: 'not found' })
    expect(await failed(trpcClient.auth.me.query())).toMatchObject({ status: 404, code: 'no-trpc' })
    answer = () => reply(403, '<html>', { 'cf-ray': 'x' })
    expect(await failed(trpcClient.auth.me.query())).toMatchObject({ status: 403, code: 'cf-access' })
    answer = () => reply(200, '<html>')
    expect(await failed(trpcClient.auth.me.query())).toMatchObject({ status: 200, code: 'bad-response' })
    answer = () => reply(403, { error: { code: 'forbidden', message: 'Access denied' } })
    expect((await failed(trpcClient.auth.me.query())).status).toBe(403)
    answer = () => reply(413, '<html>')
    expect((await failed(trpcClient.auth.me.query())).status).toBe(413)
  })

  it('says which address the server takes changes from, as api() does', async () => {
    answer = () =>
      reply(403, {
        error: 'cross-origin request refused',
        code: 'origin-mismatch',
        expected: 'https://gym.example.com'
      })
    const e = await failed(trpcClient.auth.logout.mutate())
    expect(e).toMatchObject({ status: 403, code: 'origin-mismatch' })
    expect(e.message).toContain('https://gym.example.com')
  })
})
