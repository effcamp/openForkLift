// The tRPC side of a test's stand-in for lib/api.ts, for screens that ask through lib/query.ts:
//
//   vi.mock('../lib/api.ts', async () => ({
//     api: ..., appBase: ..., remoteAuth: ...,
//     trpcFetch: (await import('../test-utils/trpc.ts')).fakeTrpcFetch((path, input) => ...)
//   }))
//
// Put a QueryClientProvider with lib/query.ts's queryClient around the screen, and clear that
// client between tests.
import type { ApiError, trpcFetch } from '../lib/api.ts'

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

/** Inside act(): lets what was asked be sent (a batch leaves on the next tick), answered and shown. */
export const answered = (): Promise<void> =>
  new Promise(r => {
    setTimeout(r, 10)
  })
