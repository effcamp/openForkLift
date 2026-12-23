/* The wire under the sync (root docs/design/SYNC.md): the two calls the app makes, and nothing of what it decides. What to
   send, when, and what an answer means are in store/profile/exchange.ts and lib/edit-list.ts. A failure rejects as api()
   rejects (ApiError): its `status` and `code` tell offline, a refused sign-in and a server error apart.

   Each is a tRPC procedure in a request of its own: another call's failure, or its size, must not fail a sync. */
import { trpcClient } from './trpc.ts'
import type { Edit, TimedRecord } from './edit-list.ts'

export type Unit = 'kg' | 'lb'

/** The unit the profile is in, and the last switch to it. */
export interface UnitSwitch {
  unit: Unit
  /** Whether that switch converted the numbers; false when it changed only the label. */
  convert: boolean
  /** When it was switched, on the server's clock. */
  at: number
}

/** What this device last heard of the server: which start of it that was, and how far it had read. */
export interface Heard {
  start?: string | null
  read?: number
}
const heardIn = ({ start, read }: Heard) => (start ? { start, read: read ?? 0 } : {})

export interface Asked extends Heard {
  /** The unit of this device's copy. */
  unit: Unit
  /** The cursor of the last answer; 0 for everything. */
  since: number
  edits: Edit[]
}
export interface Answer {
  records: TimedRecord[]
  cursor: number
  more: boolean
  written: number
  refused: { kind: string; id: string; error: string }[]
  unit: UnitSwitch | null
  start: string | null
  read: number
  putBackTo: number | null
  now?: number
}
/** Why an edit is refused whose time is later than the server's now (src/packages/db sync.ts). */
export const AHEAD = 'the time of the edit is ahead of the server'

const alone = { context: { alone: true } }

/** The whole sync in one call: the edits go in, and what was written since comes back. Safe to send twice. */
export const exchange = ({ unit, since, edits, ...heard }: Asked): Promise<Answer> =>
  trpcClient.sync.exchange.mutate({ unit, since, edits, ...heardIn(heard) }, alone) as Promise<Answer>

/** Asks the server to put the whole profile in `unit`. What it made of the records comes with the next exchange. Safe to
    ask twice: in that unit already, it changes nothing. `at`: when it was switched, for one the server does not know of. */
export const askForUnit = (
  { unit, convert, at }: Omit<UnitSwitch, 'at'> & { at?: number },
  heard: Heard
): Promise<UnitSwitch & { putBackTo: number | null; now?: number }> =>
  trpcClient.sync.switchUnit.mutate({ unit, convert, ...(at === undefined ? {} : { at }), ...heardIn(heard) }, alone)

/** The server's clock minus this device's, from one sync answer (#92): `now` is the server's clock
    as it answered, `sent` and `got` this device's around the request, so the guess is off by at
    most half the round trip. A conflict goes to the later edit (src/packages/db sync.ts), so a phone
    whose clock is wrong would win or lose it for no reason; its edits are stamped on the server's
    clock instead. An answer that took too long to tell much leaves it at `was`, unless that cannot be right
    any more. Null when the answer has no clock, or this device's was put back meanwhile. */
export function clockOffset(now: unknown, sent: number, got: number, was = 0): number | null {
  if (typeof now !== 'number' || !Number.isFinite(now) || !(got >= sent)) return null
  if (got - sent > 10_000 && was >= now - got && was <= now - sent) return was
  return Math.round(now - (sent + got) / 2)
}
