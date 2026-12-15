/* The wire under the per-record sync (root docs/WAVE3.md): the two calls the engine makes
   (store/useStore.ts), and nothing of what it decides. What to send, when, and what an answer
   means stay in the engine and lib/record-sync.ts; how a page or a batch travels is here, so the
   wire can change without touching them. A failure rejects as api() rejects (ApiError): the engine
   tells offline, a refused sign-in and a server error apart by its `status` and `code`.

   Each call is a tRPC procedure (sync.pull, sync.push) in a request of its own: another call's
   failure, or its size, must not fail a sync. A server from before tRPC (0.2.0 and older; an app is
   often updated before its server) is asked over the REST route it has. */
import { api, type ApiError } from './api.ts'
import { trpcClient } from './trpc.ts'
import type { Change, ChangeResult, SyncedRecord } from './record-sync.ts'

/** A page of the records written after a cursor. `now` is the server's clock as it answered. */
export interface PullAnswer {
  now?: unknown
  records?: SyncedRecord[]
  cursor: number
  more?: boolean
}
/** One result per change sent, in the order they were sent (the engine checks it). */
export interface PushAnswer {
  now?: unknown
  results?: ChangeResult[]
  cursor: number
}

const alone = { context: { alone: true } }
// Not trpc.ts's orRest: a sync runs often and a push can be large, so it does not ask twice each time.
// No tRPC at the server's address: REST until then, and tRPC tried again after, so an app left
// open while its server is updated moves over. Every server answers REST, so it does not matter
// whether the address changed meanwhile.
const REST_MS = 10 * 60_000
let restUntil = 0
async function overTrpc<T>(trpc: () => Promise<unknown>, rest: () => Promise<T>): Promise<T> {
  if (Date.now() < restUntil) return rest()
  try {
    // The server's answer, as the engine types it: the engine checks what it leans on.
    return (await trpc()) as T
  } catch (e) {
    if ((e as Partial<ApiError>).code !== 'no-trpc') throw e
    restUntil = Date.now() + REST_MS
    return rest()
  }
}

export const pullPage = (since: number): Promise<PullAnswer> =>
  overTrpc(
    () => trpcClient.sync.pull.query({ since }, alone),
    () => api<PullAnswer>(`/api/gym/sync?since=${since}`)
  )

/** Sends a batch. Safe to send twice: the server applies each change's `opId` once. */
export const pushBatch = (changes: Change[]): Promise<PushAnswer> =>
  overTrpc(
    () => trpcClient.sync.push.mutate({ changes }, alone),
    () => api<PushAnswer>('/api/gym/sync', { method: 'POST', body: JSON.stringify({ changes }) })
  )
