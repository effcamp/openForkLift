// The tRPC side of a test's stand-in for lib/api.ts, for screens that ask through lib/query.ts:
//
//   vi.mock('../../lib/api.ts', async () => ({
//     api: ..., appBase: ..., remoteAuth: ...,
//     trpcFetch: (await import('./trpc.ts')).fakeTrpcFetch((path, input) => ...)
//   }))
//
// Put a QueryClientProvider with lib/query.ts's queryClient around the screen, and clear that
// client between tests.
import type { ApiError, trpcFetch } from '../../lib/api.ts'

/** What an answer throws: a refusal with the status and code api()'s errors have. One without a
 * status is a server that did not answer. */
type Refusal = Partial<ApiError> & { extra?: Record<string, unknown> }

const part = async (answer: () => unknown): Promise<{ result: { data: unknown } } | { error: unknown }> => {
  try {
    return { result: { data: await answer() } }
  } catch (e) {
    const { status, code, message, extra } = e as Refusal
    if (status == null) throw e
    const data = { httpStatus: status, appCode: code ?? null, extra: extra ?? null, issues: null }
    return { error: { message, code: -32000, data } }
  }
}

/** A trpcFetch that answers each call with `answer(path, input)`: 'tokens.list' and its input. */
export const fakeTrpcFetch =
  (answer: (path: string, input: unknown) => unknown): typeof trpcFetch =>
  async (url, init) => {
    const u = new URL(url as string, 'http://test')
    const paths = decodeURIComponent(u.pathname.split('/api/trpc/')[1] ?? '').split(',')
    const batch = u.searchParams.has('batch')
    const sent = (init?.body as string | undefined) ?? u.searchParams.get('input')
    const inputs = (sent ? JSON.parse(sent) : undefined) as Record<number, unknown> | undefined
    const parts = await Promise.all(paths.map((p, i) => part(() => answer(p, batch ? inputs?.[i] : inputs))))
    return { ok: !parts.some(p => 'error' in p), json: async () => (batch ? parts : parts[0]) }
  }

const tick = () =>
  new Promise<void>(r => {
    setTimeout(r, 10)
  })
/** Inside act(): lets what was asked be sent (a batch leaves on the next tick), answered and shown.
 * Waits for it on a busy machine, but not for long: a test may hold an answer back. */
export async function answered(): Promise<void> {
  const { queryClient } = await import('../../lib/query.ts') // not at the top: lib/api.ts's stand-ins load this file
  await tick()
  for (let i = 0; i < 20 && queryClient.isFetching() + queryClient.isMutating() > 0; i++) await tick()
  await tick()
}

// The fakes' own names for the calls: the paths the server had before tRPC. A fake keeps one set
// of routes, with a method, for what api() and the tRPC client ask.
const post = (path: string) => ({ method: 'POST', path })
const REST: Record<string, { path: string; method?: string }> = {
  'system.config': { path: '/api/config' },
  'auth.me': { path: '/api/me' },
  'auth.logout': post('/api/logout'),
  'auth.logoutAll': post('/api/logout/all'),
  'push.publicKey': { path: '/api/push/public-key' },
  'push.status': { path: '/api/push/status' },
  'push.subscribe': post('/api/push/subscribe'),
  'push.unsubscribe': post('/api/push/unsubscribe'),
  'sync.pull': { path: '/api/gym/sync' },
  'sync.push': post('/api/gym/sync'),
  'sync.switchUnit': post('/api/gym/unit')
}
const asQuery = (path: string, input: unknown) =>
  path + (input ? '?' + new URLSearchParams(input as Record<string, string>).toString() : '')

/**
 * A trpcFetch for a test whose fake server answers api() by path, as the sync tests' does
 * (store/record-server.test-helper.js): each call is asked of it by its path above, so
 * one fake holds one server. `api` may be replaced later: it is read at each call.
 */
export const trpcOverRest = (api: (path: string, init?: RequestInit) => unknown): typeof trpcFetch =>
  fakeTrpcFetch((procedure, input) => {
    const route = REST[procedure]
    if (!route) throw new Error('No REST route named for ' + procedure)
    return route.method
      ? api(route.path, { method: route.method, body: JSON.stringify(input ?? {}) })
      : api(asQuery(route.path, input))
  })

/** What a stubbed fetch answers, as far as lib/api.ts reads it. */
type FakeResponse = Pick<Response, 'ok' | 'status' | 'headers' | 'json' | 'text'>
type Rest = (path: string, init: RequestInit) => Promise<FakeResponse>
/**
 * The same for a test that stubs fetch itself: the answer to a request for `/api/trpc/...` (`path`,
 * without the server's address), asked of `rest` route by route. A page that is not the server's
 * JSON comes back as it is, as a proxy would answer any address.
 */
export async function trpcHttpOverRest(path: string, init: RequestInit, rest: Rest): Promise<FakeResponse> {
  let page: FakeResponse | undefined
  const answer = await fakeTrpcFetch(async (procedure, input) => {
    const route = REST[procedure]
    if (!route) throw new Error('No REST route named for ' + procedure)
    const sent = route.method ? { method: route.method, body: JSON.stringify(input ?? {}) } : {}
    const path = route.method ? route.path : asQuery(route.path, input)
    const r = await rest(path, { headers: init.headers ?? {}, ...sent })
    let body: { error?: string; code?: string }
    try {
      body = JSON.parse(await r.text()) as typeof body
    } catch {
      page = r
      return null
    }
    if (!r.ok) throw Object.assign(new Error(body.error), { status: r.status, code: body.code })
    return body
  })(path, init)
  const body = JSON.stringify(await answer.json())
  return page ?? new Response(body, { status: answer.ok ? 200 : 207, headers: { 'content-type': 'application/json' } })
}
