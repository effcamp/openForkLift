import { readStored } from '../../lib/stored.ts'
import { type AdoptMark, type SyncBase } from './types.ts'
import * as z from 'zod/mini'

/** A key's JSON (null when it is missing; throws on what is not JSON). */
export function parseStored<T = unknown>(key: string): T | null {
  return JSON.parse(localStorage.getItem(key) as string) as T | null
}

// The shapes of the smaller keys. One that does not fit reads as missing (lib/stored.ts).
export const userShape = z.looseObject({ id: z.string() })

export const adoptShape = z.looseObject({ uid: z.string() })

export const syncShape = z.looseObject({ rev: z.number() })

export const recsShape = z.looseObject({
  server: z.string(),
  cursor: z.number(),
  known: z.record(z.string(), z.looseObject({ v: z.number(), h: z.string() })),
  inflight: z.optional(z.nullable(z.array(z.looseObject({ opId: z.string(), kind: z.string(), id: z.string() }))))
})

export const stashShape = z.looseObject({ uid: z.string(), state: z.looseObject({}) })

export const KEY = 'gym_state_v1'

// Where the saved copy stands with the server: the revision it descends from, and its own `_ts`
// at that moment. `rev` goes back to the server as `baseRev` on every push, so a write over a
// document this device never saw is refused (409) instead of dropping another device's work;
// `ts` tells a pull whether anything changed here since. Each tab keeps its own in memory (`meta`
// in the store); this marker is written beside the saved copy for whichever tab loads it next.
// See pushState/pullState.
export const SYNC_KEY = 'gym_sync'

export const RECORDS_KEY = 'gym_records' // per-record sync: { owner, server, cursor, known, inflight } (lib/record-sync.ts)

// The server's clock minus this device's, as the last sync measured it (lib/record-sync.ts clockOffset).
export const CLOCK_KEY = 'gym_clock_offset'

// Which write of the saved copy this is: a tab finds another tab's write by it (persist, joinSaved).
export const WID_KEY = 'gym_state_wid'

// Whose copy that write was: the owner (gym_owner) the writing tab held, '' for a guest's. A tab
// joins only a copy written under the owner it holds itself (joinSaved, syncFromSaved).
export const WID_OWNER_KEY = 'gym_state_owner'

export const DIRTY_KEY = 'gym_dirty' // the saved copy owes the server a change

export const SYNCED_AT_KEY = 'gym_synced_at' // when this device and the server last held the same copy

// Changes a forced sign-out or disconnect kept on this device, by server and account, until it
// reaches that server as that account again. On a phone also a file beside the state mirror.
export const STASH_KEY = 'gym_stash'

// A browser sign-out whose request never reached the server. The session cookie is HttpOnly, so
// only the server's answer to auth.logout takes it out of the browser; until that answer comes,
// boot sends the logout again instead of asking auth.me, which would sign the browser straight
// back in without the password. Any sign-in replaces the cookie and clears the mark.
export const LOGOUT_OWED_KEY = 'gym_logout_owed'

// A sign-in (or a phone's pairing) whose question about this device's own entries has not been
// answered yet (adoptProfile): { uid, rejoined, alwaysAsk }. Until it is, nothing syncs — the copy
// on this device may still be a guest's, and a pull or push in that window used to send it over the
// account's profile (QA, v1.3.9: a phone's one workout replaced the twelve on the server while the
// question was open). Kept in storage so an app killed with the question open asks it again on
// the next start instead of pushing the copy it still holds.
export const ADOPT_KEY = 'gym_adopt'

// Reads the mark with no argument, sets or clears it with one. Storage that cannot be read owes nothing.
export function logoutOwed(on?: boolean): boolean {
  try {
    if (on === undefined) return localStorage.getItem(LOGOUT_OWED_KEY) === '1'
    if (on) localStorage.setItem(LOGOUT_OWED_KEY, '1')
    else localStorage.removeItem(LOGOUT_OWED_KEY)
  } catch {
    /* private mode with storage blocked */
  }
  return false
}

export function ownerNow() {
  try {
    return localStorage.getItem('gym_owner') || ''
  } catch {
    return ''
  }
}

export function readAdopt() {
  try {
    return readStored(adoptShape, ADOPT_KEY) as AdoptMark | null
  } catch {
    return null
  }
}

export function writeAdopt(v: AdoptMark | null) {
  try {
    if (v) localStorage.setItem(ADOPT_KEY, JSON.stringify(v))
    else localStorage.removeItem(ADOPT_KEY)
  } catch {
    /* the hold in memory still stands */
  }
}

export function readStoredSync() {
  try {
    return readStored(syncShape, SYNC_KEY) as SyncBase | null
  } catch {
    return null
  }
}

export function storedOwed() {
  try {
    return localStorage.getItem(DIRTY_KEY) === '1'
  } catch {
    return false
  }
}

export function readWid() {
  try {
    return localStorage.getItem(WID_KEY)
  } catch {
    return null
  }
}

export function readOwner() {
  try {
    return localStorage.getItem('gym_owner')
  } catch {
    return null
  }
}

// The owner the saved copy was written under; null for a copy saved before this was recorded.
export function readWidOwner() {
  try {
    return localStorage.getItem(WID_OWNER_KEY)
  } catch {
    return null
  }
}
