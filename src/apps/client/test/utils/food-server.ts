// A food server for a test: plain functions answer the app's `food.*` calls over a stubbed fetch, so
// a test goes through the real client (lib/trpc.ts), batches and errors included.
import { vi } from 'vitest'
import { _signFoodIn } from '../../lib/food-waiting.ts'
import { fakeTrpcFetch } from './trpc.ts'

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

export function fakeServer(procedures: Record<string, (input: never) => unknown>) {
  _signFoodIn() // what waits is only sent for someone
  const s = {
    online: true,
    /** every call, in order */
    calls: [] as { path: string; input: Record<string, unknown> }[],
    requests: 0,
    /** the calls made since the last look, as their paths */
    asked: (): string[] => s.calls.splice(0).map(c => c.path)
  }
  const answer = fakeTrpcFetch((path, sent) => {
    const input = (sent ?? {}) as Record<string, unknown>
    s.calls.push({ path, input })
    const run = procedures[path]
    if (!run) throw new Refuse(404)
    return run(input as never)
  })
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (to, init) => {
      if (!s.online) throw new TypeError('Failed to fetch')
      s.requests++
      return new Response(JSON.stringify(await (await answer(to, init)).json()))
    })
  )
  return s
}
