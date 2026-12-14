/* How much of this device's copy the server has not seen yet.
 *
 * Signing out and disconnecting refuse to wipe a copy that still owes the server something, and
 * say how much ("3 changes are not on your server"). The store keeps a small fingerprint of the
 * last copy this device and the server agreed on — one hash per workout, weigh-in, routine and
 * custom exercise, one for everything else (settings, the week plan, working weights, notes) —
 * and counts what differs from it. It is a count of things touched, not a diff: two edits to the
 * same workout are one change, and a changed setting and a changed plan are one change together.
 */

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

type Obj = Record<string, unknown>
const field = (x: unknown, k: string): unknown => (x && typeof x === 'object' ? (x as Obj)[k] : undefined)

/** The last copy this device and the server agreed on: per-list entry hashes, and `s` for the rest. */
export interface SyncFingerprint {
  w?: Record<string, string>
  b?: Record<string, string>
  r?: Record<string, string>
  c?: Record<string, string>
  s?: string
}

// FNV-1a over the JSON text: cheap, stable across runs, and plenty to tell an entry that is the
// same from one that was edited.
function hash(v: unknown): string {
  const s = (JSON.stringify(v) as string | undefined) ?? ''
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

// String(undefined) is 'undefined', as the template literal it replaces wrote it.
const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || v == null ? String(v) : JSON.stringify(v)
const workoutKey = (w: unknown): unknown => field(w, 'id') ?? `${text(field(w, 'd'))}|${text(field(w, 'start'))}`
type ListKey = 'w' | 'b' | 'r' | 'c'
// The lists counted entry by entry, keyed the way lib/sync-merge.js unions them.
const LISTS: Record<ListKey, [string, (x: unknown) => unknown]> = {
  w: ['workouts', workoutKey],
  b: ['bodyweight', e => field(e, 'd')],
  r: ['routines', r => field(r, 'id')],
  c: ['customEx', e => field(e, 'id')]
}
const LIST_KEYS = Object.keys(LISTS) as ListKey[]
// Not content: the stamps and the revision say when, not what (`deleted` and `edited` go with a
// change the lists or the rest already count); the running workout never syncs.
const NOT_CONTENT = new Set(['_ts', '_rev', 'active', 'deleted', 'edited', ...Object.values(LISTS).map(([f]) => f)])

/** A fingerprint of `S`: per-entry hashes of the counted lists, one hash (`s`) for the rest. */
export function syncFingerprint(S: unknown): SyncFingerprint {
  const fp: SyncFingerprint = {}
  for (const k of LIST_KEYS) {
    const [name, key] = LISTS[k]
    const hashes: Record<string, string> = {}
    for (const x of list(field(S, name))) {
      const id = key(x)
      // An id is a string; an odd one is keyed by its text, as a property name always was.
      if (id != null) hashes[text(id)] = hash(x)
    }
    fp[k] = hashes
  }
  const rest: Obj = {}
  const state: Obj = S && typeof S === 'object' ? (S as Obj) : {}
  for (const f of Object.keys(state).sort()) if (!NOT_CONTENT.has(f)) rest[f] = state[f]
  fp.s = hash(rest)
  return fp
}

/**
 * How many entries of `S` were added, edited or removed since the copy `fp` was taken of, plus
 * one when anything else changed. null when there is no fingerprint to compare with — the device
 * last agreed with the server before it kept one, so it cannot say how much is waiting.
 */
export function countChanges(S: unknown, fp: SyncFingerprint | null | undefined): number | null {
  if (!fp || typeof fp !== 'object') return null
  const now = syncFingerprint(S)
  let n = now.s !== fp.s ? 1 : 0
  for (const k of LIST_KEYS) {
    const a = now[k] ?? {}
    const b = fp[k] ?? {}
    for (const id of Object.keys(a)) if (a[id] !== b[id]) n++
    for (const id of Object.keys(b)) if (!(id in a)) n++
  }
  return n
}
