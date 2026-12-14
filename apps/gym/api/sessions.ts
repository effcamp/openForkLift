/* Sessions: every way a device stays signed in, one row each in db.sessions, stored in core.sessions (docs/WAVE2_DESIGN.md).
 *
 * A browser gets its token in an HttpOnly cookie (`kind: 'browser'`, a sliding expiry); the phone
 * app gets one to send as a Bearer (`kind: 'device'`, a label the owner reads in Settings). A
 * device's row ends after `idleDays` without a use (DEVICE_IDLE_DAYS, 180), and its token is
 * replaced once it is `rotateDays` old (DEVICE_ROTATE_DAYS, 30; see rotateDevice). Either is 32 random bytes the server never stores: a row keeps only
 * the token's SHA-256, so a copy of the database cannot be replayed as a session. A row is revoked by
 * deleting it; "sign out everywhere" and a new password delete them all.
 *
 *   { id, h, userId, kind, label, created, lastUsed, exp, rot?, nh?, nat?, ph?, pexp? }
 *
 * `id` is a short public handle for Settings (never the token, never its hash). `exp` is null for
 * a device. `lastUsed` is written at most once an hour, so a request does not cost a save. `rot`
 * is when a device's current token was made (its `created` until the first rotation), and `nh`
 * the hash of the token it was offered in its place and has not used yet (offered at `nat`). `ph`
 * is the token a rotation replaced, still good until `pexp` (GRACE_MS after the switch).
 *
 * Pure functions over the db object; server.js saves it to the database after a call that returns
 * true or changes rows. */
import crypto from 'node:crypto'

export type SessionKind = 'browser' | 'device'
/** One row of db.sessions (see above). */
export interface SessionRow {
  id: string
  h: string
  userId: string
  kind: SessionKind
  label: string
  created: number
  lastUsed: number
  exp: number | null
  rot?: number
  nh?: string
  nat?: number
  ph?: string
  pexp?: number
}
/** The part of the server's state these functions read and change. */
export interface SessionsDb {
  sessions?: SessionRow[]
}
export interface SessionListing {
  id: string
  kind: SessionKind
  label: string
  created: number
  lastUsed: number
  current?: true
}

export const TOKEN_PREFIX = 'fls_'
export const KINDS: readonly SessionKind[] = ['browser', 'device']
const isKind = (k: string): k is SessionKind => (KINDS as readonly string[]).includes(k)
export const MAX_LABEL = 60
export const MAX_SESSIONS = 50
const TOUCH_MS = 3600000
const DAY = 86400000
export const GRACE_MS = 10 * 60000

const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
const rows = (db: SessionsDb): SessionRow[] => (Array.isArray(db.sessions) ? db.sessions : (db.sessions = []))

export const cleanLabel = (v: unknown): string =>
  typeof v === 'string'
    ? v
        // oxlint-disable-next-line no-control-regex -- control characters are what it takes out
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, MAX_LABEL)
    : ''

/** Makes a session for `user` and returns { token, row }. A browser's lasts `days` from its last use. */
export function createSession(
  db: SessionsDb,
  user: { id: string },
  {
    kind = 'browser',
    label = '',
    days = 90,
    now = Date.now()
  }: { kind?: string; label?: unknown; days?: number; now?: number } = {}
): { token: string; row: SessionRow } {
  if (!isKind(kind)) throw new Error('unknown session kind ' + kind)
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url')
  const row: SessionRow = {
    id: 's_' + crypto.randomBytes(6).toString('hex'),
    h: sha(token),
    userId: user.id,
    kind,
    label: cleanLabel(label),
    created: now,
    lastUsed: now,
    exp: kind === 'browser' ? now + days * DAY : null
  }
  const list = rows(db)
  list.push(row)
  // A ceiling, so a script signing in in a loop cannot grow the table without end: past it the
  // browser session used longest ago goes first, a device only when there are no browsers left.
  const mine = list.filter(r => r.userId === user.id)
  if (mine.length > MAX_SESSIONS) {
    const victim = mine
      .filter(r => r !== row)
      .sort((a, b) => (a.kind === b.kind ? a.lastUsed - b.lastUsed : a.kind === 'browser' ? -1 : 1))[0]
    db.sessions = list.filter(r => r !== victim)
  }
  return { token, row }
}

const idleGone = (r: SessionRow, now: number, idleDays: number) =>
  r.kind === 'device' && idleDays > 0 && now - (r.lastUsed || r.created || 0) > idleDays * DAY

/** The row a token stands for, as { row, next }; { gone } for a row the token matched that ended
 *  (expired or, a device, idle too long), which is dropped; null for none (unknown or malformed).
 *  `next` is true when the token was the one a rotation offered: it is the device's token from
 *  now on and the row changed (worth a save). The token it replaced keeps working for GRACE_MS
 *  more, so requests the app started before it switched do not fail. */
export interface MatchOptions {
  now?: number
  idleDays?: number
}
export type SessionMatch =
  | { row: SessionRow; next: boolean; gone?: never }
  | { gone: SessionRow; row?: never; next?: never }
export function matchSession(
  db: SessionsDb,
  token: unknown,
  { now = Date.now(), idleDays = 0 }: MatchOptions = {}
): SessionMatch | null {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null
  const h = sha(token)
  const row = rows(db).find(r => r.h === h || (r.nh && r.nh === h) || (r.ph && r.ph === h && (r.pexp ?? 0) > now))
  if (!row) return null
  if ((row.exp != null && row.exp <= now) || idleGone(row, now, idleDays)) {
    db.sessions = rows(db).filter(r => r !== row)
    return { gone: row }
  }
  if (row.h === h || row.ph === h) return { row, next: false }
  row.ph = row.h
  row.pexp = now + GRACE_MS
  row.h = h
  row.rot = now
  delete row.nh
  delete row.nat
  return { row, next: true }
}

/** The row a token stands for, or null (matchSession without the detail). */
export function findSession(db: SessionsDb, token: unknown, opts?: MatchOptions): SessionRow | null {
  return matchSession(db, token, opts)?.row ?? null
}

/** A device whose token is `rotateDays` old (from `rot`, else `created`) gets a new one: returns
 *  it, to hand to the app, and remembers only its hash (`nh`) and when it was offered (`nat`).
 *  The old token keeps working until the new one is first used, so an answer the app never got
 *  costs nothing. An offer is not made again for a day, so an app that never takes one (an older
 *  build) does not cost a save at every start. null when no rotation is due. */
export function rotateDevice(
  row: SessionRow,
  { rotateDays = 30, now = Date.now() }: { rotateDays?: number; now?: number } = {}
): string | null {
  if (row.kind !== 'device' || !(rotateDays > 0)) return null
  if (now - (row.rot || row.created || 0) < rotateDays * DAY) return null
  if (row.nh && now - (row.nat || 0) < DAY) return null
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url')
  row.nh = sha(token)
  row.nat = now
  return token
}

/** Notes a use. Slides a browser's expiry. True when the row changed enough to be worth a save. */
export function touchSession(
  row: SessionRow,
  { days = 90, now = Date.now() }: { days?: number; now?: number } = {}
): boolean {
  if (now - (row.lastUsed || 0) < TOUCH_MS) return false
  row.lastUsed = now
  if (row.kind === 'browser') row.exp = now + days * DAY
  return true
}

/** What Settings lists: no hash, newest use first. `current` marks the caller's own. */
export function listSessions(db: SessionsDb, userId: string, currentId: string | null = null): SessionListing[] {
  return rows(db)
    .filter(r => r.userId === userId)
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))
    .map(r => ({
      id: r.id,
      kind: r.kind,
      label: r.label || '',
      created: r.created,
      lastUsed: r.lastUsed,
      ...(r.id === currentId ? { current: true } : {})
    }))
}

/** Removes one session of `userId` by its id. True when there was one. */
export function revokeSession(db: SessionsDb, userId: string, id: unknown): boolean {
  const before = rows(db).length
  db.sessions = rows(db).filter(r => !(r.userId === userId && r.id === id))
  return db.sessions.length !== before
}

/** Removes every session of `userId` but `keepId`. Returns how many went. */
export function revokeAllSessions(db: SessionsDb, userId: string, keepId: string | null = null): number {
  const before = rows(db).length
  db.sessions = rows(db).filter(r => r.userId !== userId || r.id === keepId)
  return before - db.sessions.length
}

/** Drops every expired browser session, and every device idle past `idleDays` (0: never). The
 *  rows that went, so the caller can log them. */
export function sweepSessions(db: SessionsDb, { now = Date.now(), idleDays = 0 }: MatchOptions = {}): SessionRow[] {
  const gone = rows(db).filter(r => (r.exp != null && r.exp <= now) || idleGone(r, now, idleDays))
  if (gone.length) db.sessions = rows(db).filter(r => !gone.includes(r))
  return gone
}
