// For tests: a server that answers the app's tRPC calls from plain functions, over a stubbed fetch,
// so a test goes through the real client (lib/trpc.ts), batches and errors included.
import { vi } from 'vitest'

/** What a procedure refuses with, as nutrition's handlers do. */
export class Refuse extends Error {
  readonly status: number
  readonly code: string | null
  constructor(status: number, code: string | null = null) {
    super('Meant for developers')
    this.status = status
    this.code = code
  }
}
export interface FakeCall {
  path: string
  input: Record<string, unknown>
}

export function fakeServer(procedures: Record<string, (input: never) => unknown>) {
  const s = {
    online: true,
    /** every call, in order */
    calls: [] as FakeCall[],
    requests: 0,
    /** the calls made since the last look, as their paths */
    asked: (): string[] => s.calls.splice(0).map(c => c.path)
  }
  const one = async (path: string, input: Record<string, unknown>) => {
    s.calls.push({ path, input })
    try {
      const run = procedures[path]
      if (!run) throw new Refuse(404)
      return { result: { data: await run(input as never) } }
    } catch (e) {
      if (!(e instanceof Refuse)) throw e
      const data = { code: 'X', httpStatus: e.status, appCode: e.code, extra: null, issues: null }
      return { error: { message: e.message, code: -32000, data } }
    }
  }
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (to, init) => {
      if (!s.online) throw new TypeError('Failed to fetch')
      s.requests++
      const url = new URL(to as string, 'http://x')
      const paths = decodeURIComponent(url.pathname.split('/api/trpc/')[1] ?? '').split(',')
      const raw = init?.method === 'POST' ? (init.body as string) : url.searchParams.get('input')
      const sent = JSON.parse(raw ?? 'null') as Record<string, Record<string, unknown>> | null
      const batch = url.searchParams.has('batch')
      const answers = await Promise.all(paths.map((p, i) => one(p, (batch ? sent?.[i] : sent) ?? {})))
      return new Response(JSON.stringify(batch ? answers : answers[0]))
    })
  )
  return s
}
