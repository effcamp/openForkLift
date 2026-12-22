/* The wire under the per-record sync (root docs/design/SYNC.md): the calls the engine makes
   (store/profile/), and nothing of what it decides. What to send, when, and what an answer
   means stay in the engine and lib/record-sync.ts; how a page or a batch travels is here, so the
   wire can change without touching them. A failure rejects as api() rejects (ApiError): the engine
   tells offline, a refused sign-in and a server error apart by its `status` and `code`.

   Each call is a tRPC procedure (sync.pull, sync.push, sync.switchUnit) in a request of its own: another call's
   failure, or its size, must not fail a sync. */
import { trpcClient } from './trpc.ts'
import { saysHeard, type Heard } from './put-back.ts'
import type { Change, ChangeResult, SyncedRecord } from './record-sync.ts'

/** What each answer says of the server itself (lib/put-back.ts); an older server says nothing. */
interface ServerSays {
  /** Its last start. */
  start?: string | null
  /** It was put back to an earlier backup since what this device heard: its records are as this device knew them
      up to here. A push then wrote nothing. */
  putBackTo?: number | null
}

/** A page of the records written after a cursor. `now` is the server's clock as it answered. */
export interface PullAnswer extends ServerSays {
  now?: unknown
  records?: SyncedRecord[]
  cursor: number
  more?: boolean
}
/** One result per change sent, in the order they were sent (the engine checks it). */
export interface PushAnswer extends ServerSays {
  now?: unknown
  results?: ChangeResult[]
  cursor: number
}

const alone = { context: { alone: true } }
// The server's answers, as the engine types them: the engine checks what it leans on.
export const pullPage = (since: number, heard?: Heard): Promise<PullAnswer> =>
  trpcClient.sync.pull.query({ since, ...saysHeard(heard) }, alone) as Promise<PullAnswer>

/** Sends a batch. Safe to send twice: the server applies each change's `opId` once. */
export const pushBatch = (changes: Change[], heard?: Heard): Promise<PushAnswer> =>
  trpcClient.sync.push.mutate({ changes, ...saysHeard(heard) }, alone) as Promise<PushAnswer>

/** Asks the server to put the whole profile in `unit`. What it made of the records comes with the next pull. Safe to
    ask twice: in that unit already, it changes nothing. */
export const askForUnit = (
  unit: 'kg' | 'lb',
  convert: boolean,
  heard?: Heard
): Promise<ServerSays & { now?: unknown }> =>
  trpcClient.sync.switchUnit.mutate({ unit, convert, ...saysHeard(heard) }, alone)
