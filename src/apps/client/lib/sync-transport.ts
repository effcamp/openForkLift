/* The wire under the per-record sync (root docs/design/SYNC.md): the two calls the engine makes
   (store/useStore.ts), and nothing of what it decides. What to send, when, and what an answer
   means stay in the engine and lib/record-sync.ts; how a page or a batch travels is here, so the
   wire can change without touching them. A failure rejects as api() rejects (ApiError): the engine
   tells offline, a refused sign-in and a server error apart by its `status` and `code`.

   Each call is a tRPC procedure (sync.pull, sync.push) in a request of its own: another call's
   failure, or its size, must not fail a sync. */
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
// The server's answers, as the engine types them: the engine checks what it leans on.
export const pullPage = (since: number): Promise<PullAnswer> =>
  trpcClient.sync.pull.query({ since }, alone) as Promise<PullAnswer>

/** Sends a batch. Safe to send twice: the server applies each change's `opId` once. */
export const pushBatch = (changes: Change[]): Promise<PushAnswer> =>
  trpcClient.sync.push.mutate({ changes }, alone) as Promise<PushAnswer>
