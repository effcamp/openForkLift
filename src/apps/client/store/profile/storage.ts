import { readStored } from '../../lib/stored.ts'
import { type AdoptMark } from './types.ts'
import * as z from 'zod/mini'

/** A key's JSON (null when it is missing; throws on what is not JSON). */
export function parseStored<T = unknown>(key: string): T | null {
  return JSON.parse(localStorage.getItem(key) as string) as T | null
}

// The shapes of the smaller keys. One that does not fit reads as missing (lib/stored.ts).
export const userShape = z.looseObject({ id: z.string() })

export const adoptShape = z.looseObject({ uid: z.string() })

export const recsShape = z.looseObject({
  server: z.string(),
  cursor: z.number(),
  known: z.record(z.string(), z.looseObject({ v: z.number(), h: z.string() })),
  inflight: z.optional(z.nullable(z.array(z.looseObject({ opId: z.string(), kind: z.string(), id: z.string() }))))
})

export const stashShape = z.looseObject({ uid: z.string(), state: z.looseObject({}) })

export const KEY = 'gym_state_v1'

// Where the saved copy stood with the server under the whole-document sync, which is gone (records
// replaced it). Nothing reads it; it is only removed, so a device that still has one sheds it.
export const OLD_SYNC_KEY = 'gym_sync'

export const RECORDS_KEY = 'gym_records' // per-record sync: { owner, server, cursor, known, inflight, edits } (lib/record-sync.ts)

// The server's clock minus this device's, as the last sync measured it (lib/record-sync.ts clockOffset).
export const CLOCK_KEY = 'gym_clock_offset'

// The server's clock in its last answer: an edit made after it is not from before it (lib/edit-times.ts).
export const HEARD_KEY = 'gym_clock_heard'

// Which write of the saved copy this is: a tab finds another tab's write by it (persist, joinSaved).
export const WID_KEY = 'gym_state_wid'

// The last writes that one was made on top of, itself at the end: two tabs that save in the same moment do not
// see each other's, and the later copy then lacks what the other one saved (syncFromSaved).
export const WID_LINE_KEY = 'gym_state_wids'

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

/** The writes the saved copy holds, as far back as they are kept; none when it does not say. */
export function readWidLine(): string[] {
  try {
    const line = (localStorage.getItem(WID_LINE_KEY) ?? '').split(' ')
    return line.at(-1) === readWid() ? line : []
  } catch {
    return []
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
