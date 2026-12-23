/* What could not be read when it was loaded (lib/saved-data.ts), and what was edited here and lost to
   a later edit elsewhere (store/profile/exchange.ts), kept as it was until the person saves it as a
   file or removes it (Settings, components/SetAside.tsx), so that going on without it never loses it
   without a word. It stays on this device: never synced, never read back into the profile. A
   sign-out leaves it, as it leaves the copies kept aside (the store's keepAside): it may be the only
   one there is. It is listed again for the same account only.

   Pieces (a workout, a setting) go in one list. A saved copy that is not JSON at all goes under a
   key of its own as the plain text it was: as JSON in the list it would grow by its escapes, and
   near the storage limit no longer fit where it came from. */
import * as z from 'zod/mini'
import { readStored, strings } from './stored.ts'
import type { Broken } from './saved-data.ts'

/** Where it was read: this device's saved copy, the phone's file, a kept copy, or the server. 'lost': it could be read, and
    was edited here, and a later edit elsewhere or the server's refusal stands. */
export type Source = 'device' | 'file' | 'kept' | 'server' | 'lost'
export interface SetAside {
  at: number
  /** Whose data it was: the account's id, '' for none. */
  owner: string
  from: Source
  key: string
  why: string
  data: unknown
}

// Keys sorted, so the hash does not depend on the order the server's JSON comes back in.
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical((v as Record<string, unknown>)[k])])
        )
      : v
// An object the store did not replace is the same object, so its hash is kept.
const hashes = new WeakMap<object, string>()
/** A short hash of a record's data (cyrb53 over its canonical JSON). */
export function hashOf(data: unknown): string {
  if (data && typeof data === 'object') {
    const h = hashes.get(data)
    if (h) return h
  }
  const s = JSON.stringify(canonical(data ?? null))
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const out = (h2 >>> 0).toString(36) + '.' + (h1 >>> 0).toString(36)
  if (data && typeof data === 'object') hashes.set(data, out)
  return out
}

const KEY = 'gym_set_aside'
const TEXT = 'gym_unread_copy:' // + when it was set aside, then whose: gym_unread_copy:1765771200000:u1
const pieces = z.array(z.looseObject({ at: z.number(), owner: z.string(), key: z.string() }))

// What the person removed, by owner, key and hash: the server may still have it, and it is not news
// each time the app starts.
const REMOVED = 'gym_set_aside_removed'
const REMOVED_MAX = 500
const removed = () => readStored(strings, REMOVED) ?? []
const nameOf = (owner: string, key: string, data: unknown) => owner + ' ' + hashOf(data) + ' ' + key

// What storage would not take, for as long as the app is open.
let unsaved: SetAside[] = []
const stored = () => (readStored(pieces, KEY) as SetAside[] | null) ?? []

const save = (list: SetAside[]): boolean => {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

/** Keeps the pieces that lost something. Answers how many were not kept already. */
export function setAside(broken: Broken[], from: Source, owner: string): number {
  if (!broken.some(b => b.lost)) return 0
  const had = new Set([...[...stored(), ...unsaved].map(x => nameOf(x.owner, x.key, x.data)), ...removed()])
  const fresh = broken
    .filter(b => b.lost && !had.has(nameOf(owner, b.key, b.data)))
    .map(b => ({ at: Date.now(), owner, from, key: b.key, why: b.why, data: b.data }))
  if (!fresh.length) return 0
  unsaved = [...unsaved, ...fresh]
  saveUnsaved()
  return fresh.length
}
/** When the piece `key` was set aside; 0 when it is not kept in the storage, -1 when the person removed it. */
export function asideSince(owner: string, key: string): number {
  const kept = stored().find(x => x.owner === owner && x.key === key)
  if (kept) return kept.at
  return removed().some(name => name.startsWith(owner + ' ') && name.endsWith(' ' + key)) ? -1 : 0
}
/** Tries again what storage refused: after a smaller copy was written, there may be room. True when
    nothing is left that only this run of the app holds. */
export function saveUnsaved(): boolean {
  if (unsaved.length && save([...stored(), ...unsaved])) unsaved = []
  return !unsaved.length
}

/** Keeps a whole copy that is not JSON, as text. `from`: the key it is under, whose room it takes. */
export function setAsideText(text: string, owner: string, from?: string): boolean {
  const key = TEXT + Date.now() + ':' + owner
  if (listSetAside(owner).copies.includes(text)) return false // the same one as at the last start
  try {
    localStorage.setItem(key, text)
  } catch {
    // Two of it do not fit: it moves. Put back where it was if even that fails.
    if (!from) return false
    try {
      localStorage.removeItem(from)
      localStorage.setItem(key, text)
    } catch {
      try {
        localStorage.setItem(from, text)
      } catch {
        /* storage refuses everything */
      }
      return false
    }
  }
  if (from) localStorage.removeItem(from)
  return true
}

const textKeys = (owner: string) => {
  const out: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith(TEXT) && k.slice(k.indexOf(':', TEXT.length) + 1) === owner) out.push(k)
  }
  return out
}

/** What is kept for `owner`: the pieces, and the copies that are only text. */
export function listSetAside(owner: string): { pieces: SetAside[]; copies: string[] } {
  try {
    return {
      pieces: [...stored(), ...unsaved].filter(x => x.owner === owner),
      copies: textKeys(owner).map(k => localStorage.getItem(k) ?? '')
    }
  } catch {
    return { pieces: unsaved.filter(x => x.owner === owner), copies: [] }
  }
}
/** Removes all of it, for `owner`. */
export function dropSetAside(owner: string): void {
  const gone = listSetAside(owner).pieces.map(x => nameOf(x.owner, x.key, x.data))
  unsaved = unsaved.filter(x => x.owner !== owner)
  save(stored().filter(x => x.owner !== owner))
  try {
    for (const k of textKeys(owner)) localStorage.removeItem(k)
    if (gone.length) localStorage.setItem(REMOVED, JSON.stringify([...removed(), ...gone].slice(-REMOVED_MAX)))
  } catch {
    /* storage blocked */
  }
}
