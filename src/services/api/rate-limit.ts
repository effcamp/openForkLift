/* In-memory throttling for the password routes (#118).
 *
 * The password is the one secret a person chooses (passkeys, invites and pairing codes are
 * gone), so the API has to say no after enough wrong answers instead of leaving that to
 * whatever proxy the self-hoster did or did not put in front.
 *
 * Two shapes, both small enough to read in one sitting:
 *
 *   backoff  counts failures per key (an address, an account name). The first `free` cost
 *            nothing; every one after that locks the key for `baseMs`, doubling each time up
 *            to `maxMs`. A key forgets after `forgetMs` without a failure, or when the caller
 *            reports a success. This is what stands between an attacker and a password.
 *   window   counts every request per key in a fixed window — a plain budget, so one address
 *            cannot make the server run the password hash as fast as it can send.
 *
 * A failure can be counted before its answer is known (backoff.attempt), and taken back once
 * it turns out not to be one. A password check takes tens of milliseconds; counted only when it
 * came back, a burst sent all at once was checked in full before the first failure landed.
 *
 * Both live in a Map that never grows past `maxKeys`: a key that is not locked and has gone
 * quiet is swept every minute, and when the Map is full anyway the key with the least to lose
 * makes room — for a backoff, the unlocked one with the fewest failures. Evicting a *locked*
 * key, or one halfway to its lock, would hand an attacker a way to reset a count by flooding
 * fresh keys that cost one failure each, so those go last, and a key the caller marks with
 * `keep` never goes at all. The maps live in memory; server.ts stores the per-account backoff in
 * Postgres (snapshot/load, #100) so that a restart, or a crash someone causes, does not lift the
 * pause that protects the password. The per-address counts stay in memory: they churn, and a
 * restart gives back only minutes.
 *
 * `now` is injectable so the tests can walk the clock instead of sleeping. */

const MINUTE = 60000

// `rank(entry)` says what a key has to lose: the lowest is evicted first, the least recently used
// among equals. 0 is as low as it goes, so the scan stops at the first. `keep(key)` is never
// evicted; it is asked only of a key that would otherwise be the one, because it may be slow.
function boundedMap<V>(maxKeys: number, rank: (e: V) => number, keep: (key: string) => boolean = () => false) {
  const m = new Map<string, V>()
  return {
    get: (k: string) => m.get(k),
    // Re-inserted on every touch, so iteration order is least recently used first.
    set(k: string, v: V) {
      m.delete(k)
      if (m.size >= maxKeys) {
        let victim: string | undefined,
          best = Infinity
        for (const [key, e] of m) {
          const r = rank(e)
          if (r < best && !keep(key)) {
            best = r
            victim = key
            if (r <= 0) break
          }
        }
        // Nothing but kept keys: the Map grows past maxKeys by those, which the caller bounds.
        if (victim !== undefined) m.delete(victim)
      }
      m.set(k, v)
    },
    delete: (k: string) => m.delete(k),
    entries: () => m.entries(),
    get size() {
      return m.size
    }
  }
}

// `onChange()` is called after anything that changes a count or a pause, so a caller can keep
// some keys somewhere that outlives the process (server.ts keeps the account's in Postgres);
// `snapshot(pick)` and `load(saved)` are the two ends of that.
interface BackoffEntry {
  n: number
  until: number
  last: number
  calm?: number | undefined
  open?: number
}
/** What snapshot() gives and load() takes back: settled failures per key. */
export type BackoffSnapshot = Record<string, { n: number; until: number; last: number }>
export interface BackoffOptions {
  free?: number
  baseMs?: number
  maxMs?: number
  forgetMs?: number
  maxKeys?: number
  keep?: (key: string) => boolean
  onChange?: () => void
  now?: () => number
}
export function createBackoff({
  free = 5,
  baseMs = MINUTE,
  maxMs = 60 * MINUTE,
  forgetMs = 24 * 60 * MINUTE,
  maxKeys = 10000,
  keep = () => false,
  onChange = () => {},
  now = Date.now
}: BackoffOptions = {}) {
  const locked = (e: BackoffEntry) => e.until > now()
  // Unlocked keys by their count, then locked ones: a flood of keys with one failure each only
  // ever pushes out its own kind.
  const map = boundedMap<BackoffEntry>(maxKeys, e => (locked(e) ? 1e9 : 0) + Math.max(0, e.n - 1), keep)
  const fresh = (e: BackoffEntry | undefined): e is BackoffEntry => !!e && now() - Math.max(e.last, e.until) <= forgetMs
  // `calm` is the pause the key had before attempts still in flight pushed it over `free`: what
  // it goes back to once they are all taken back, whichever order they settle in. A real failure
  // over `free` earns its own pause, which no undo lifts (calm is dropped then).
  function bump(key: string, real: boolean) {
    const prev = map.get(key)
    const e: BackoffEntry = fresh(prev) ? prev : { n: 0, until: 0, last: 0 }
    const wasUntil = e.until
    e.n += 1
    e.last = now()
    let lock = 0
    if (e.n > free) {
      if (real) e.calm = undefined
      else if (e.n === free + 1) e.calm = wasUntil
      lock = Math.min(maxMs, baseMs * 2 ** Math.min(30, e.n - free - 1))
      e.until = e.last + lock
    }
    if (!real) e.open = (e.open || 0) + 1
    map.set(key, e)
    // An attempt still being checked is not news to anyone keeping the counts: its answer is.
    if (real) onChange()
    return { e, lock: Math.ceil(lock / 1000) }
  }
  return {
    /** Seconds the key still has to wait, 0 when it may try. */
    retryAfter(key: string): number {
      const e = map.get(key)
      return e && locked(e) ? Math.ceil((e.until - now()) / 1000) : 0
    },
    /** One more failure. Returns the lock in seconds this failure caused, 0 for none. */
    fail: (key: string): number => bump(key, true).lock,
    /** An attempt whose answer is not known yet, counted as a failure from the moment it starts,
     *  so that attempts running side by side are all counted before any of them is answered.
     *  Returns the lock in seconds it started (0 for none) and `undo()`, which takes the attempt
     *  back once it turns out not to have been a failure after all. */
    attempt(key: string): { lock: number; keep(): void; undo(): void } {
      const { e, lock } = bump(key, false)
      let open = true
      return {
        lock,
        /** The answer was a failure: the attempt stays counted, now as a settled one. */
        keep() {
          if (!open) return
          open = false
          if (map.get(key) !== e) return
          e.open = (e.open ?? 0) - 1
          // A real failure over `free` keeps the pause it started, as one counted by fail() would.
          if (e.n - e.open > free) e.calm = undefined
          onChange()
        },
        undo() {
          if (!open) return
          open = false
          // Cleared, forgotten or evicted since: nothing of this attempt is left to take back.
          if (map.get(key) !== e) return
          e.n -= 1
          e.open = (e.open ?? 0) - 1
          // Back at or under `free`, the pause the attempts started goes with them, unless a real
          // failure earned one meanwhile. Restoring the pause from before *this* attempt went
          // wrong when attempts settled out of order: eight sign-ins side by side, all taken
          // back, left the name paused for two minutes without a single wrong password.
          if (e.n <= free && e.calm !== undefined) {
            e.until = e.calm
            e.calm = undefined
          }
          if (e.n <= 0 && !locked(e)) map.delete(key)
        }
      }
    },
    /** A success: the key starts over. */
    clear(key: string): void {
      if (map.delete(key)) onChange()
    },
    sweep() {
      let gone = false
      for (const [k, e] of map.entries())
        if (!locked(e) && !fresh(e)) {
          map.delete(k)
          gone = true
        }
      if (gone) onChange()
    },
    /** The keys `pick` chooses, as plain { n, until, last } to store: settled failures only. An
     *  attempt still being checked is left out, with any pause only it started, so a crash in
     *  the middle of a right password cannot leave the account paused. */
    snapshot(pick: (key: string) => boolean = () => true): BackoffSnapshot {
      const out: BackoffSnapshot = {}
      for (const [k, e] of map.entries()) {
        const n = e.n - (e.open || 0)
        if (pick(k) && fresh(e) && n > 0) out[k] = { n, until: n > free ? (e.calm ?? e.until) : 0, last: e.last }
      }
      return out
    },
    /** Puts back what snapshot() gave, as at a restart. Anything malformed or forgotten is skipped. */
    load(saved: unknown): void {
      if (!saved || typeof saved !== 'object') return
      for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
        const f = (name: string): number =>
          v && typeof v === 'object' ? Number((v as Record<string, unknown>)[name]) : NaN
        const e: BackoffEntry = { n: Math.floor(f('n')), until: f('until'), last: f('last') }
        if (!(e.n > 0) || !Number.isFinite(e.until) || !Number.isFinite(e.last)) continue
        // A clock that was ahead must not leave a pause longer than the longest there is, nor a
        // count that outlives forgetMs.
        e.until = Math.min(e.until, now() + maxMs)
        e.last = Math.min(e.last, now())
        if (fresh(e)) map.set(k, e)
      }
    },
    get size() {
      return map.size
    }
  }
}

interface WindowEntry {
  start: number
  count: number
}
export function createWindow({
  max = 60,
  windowMs = MINUTE,
  maxKeys = 10000,
  now = Date.now
}: {
  max?: number
  windowMs?: number
  maxKeys?: number
  now?: () => number
} = {}) {
  const over = (e: WindowEntry) => e.count > max && now() - e.start < windowMs
  const map = boundedMap<WindowEntry>(maxKeys, e => (over(e) ? 1 : 0))
  return {
    /** Counts this request. Returns 0 when it is within budget, else seconds to wait. */
    take(key: string): number {
      let e = map.get(key)
      if (!e || now() - e.start >= windowMs) e = { start: now(), count: 0 }
      e.count += 1
      map.set(key, e)
      return e.count > max ? Math.max(1, Math.ceil((e.start + windowMs - now()) / 1000)) : 0
    },
    sweep() {
      for (const [k, e] of map.entries()) if (now() - e.start >= windowMs) map.delete(k)
    },
    get size() {
      return map.size
    }
  }
}
