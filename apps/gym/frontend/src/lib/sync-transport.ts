/* The wire under the per-record sync (root docs/WAVE3.md): the two calls the engine makes
   (store/useStore.ts), and nothing of what it decides. What to send, when, and what an answer
   means stay in the engine and lib/record-sync.ts; how a page or a batch travels is here, so the
   wire can change without touching them. A failure rejects as api() rejects (ApiError): the engine
   tells offline, a refused sign-in and a server error apart by its `status` and `code`. */
import { api } from './api.ts'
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

export const pullPage = (since: number): Promise<PullAnswer> => api<PullAnswer>(`/api/gym/sync?since=${since}`)

export const pushBatch = (changes: Change[]): Promise<PushAnswer> =>
  api<PushAnswer>('/api/gym/sync', { method: 'POST', body: JSON.stringify({ changes }) })
