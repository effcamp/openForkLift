// The tRPC side of a test's stand-in for lib/api.ts, for screens that ask through lib/query.ts:
//
//   vi.mock('../lib/api.ts', async () => ({
//     api: ..., appBase: ..., remoteAuth: ...,
//     trpcFetch: (await import('../test-utils/trpc.js')).fakeTrpcFetch((path, input) => ...)
//   }))
//
// `answer(path, input)` gets 'tokens.list' and its input, and returns the output or throws an error
// shaped like api()'s ({ status, code }); one without a status is a server that did not answer.

const part = async fn => {
  try { return { result: { data: await fn() } } } catch (e) {
    if (e?.status == null) throw e
    return { error: { message: e.message, code: -32000, data: { httpStatus: e.status, appCode: e.code ?? null, extra: e.extra ?? null, issues: null } } }
  }
}
export const fakeTrpcFetch = answer => async (url, init) => {
  const u = new URL(url, 'http://test')
  const paths = decodeURIComponent(u.pathname.split('/api/trpc/')[1]).split(',')
  const batch = u.searchParams.has('batch')
  const sent = init?.body ?? u.searchParams.get('input')
  const inputs = sent ? JSON.parse(sent) : undefined
  const parts = await Promise.all(paths.map((p, i) => part(() => answer(p, batch ? inputs?.[i] : inputs))))
  return { ok: !parts.some(p => p.error), json: async () => (batch ? parts : parts[0]) }
}


/** Inside act(): lets what was asked be sent (a batch leaves on the next tick), answered and shown. */
export const answered = () => new Promise(r => { setTimeout(r, 10) })
