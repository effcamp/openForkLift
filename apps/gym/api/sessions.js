/* Sessions: every way a device stays signed in, one row each in db.sessions (docs/WAVE2_DESIGN.md).
 *
 * A browser gets its token in an HttpOnly cookie (`kind: 'browser'`, a sliding expiry); the phone
 * app gets one to send as a Bearer (`kind: 'device'`, no expiry while it is used, a label the
 * owner reads in Settings). Either is 32 random bytes the server never stores: a row keeps only
 * the token's SHA-256, so a copy of db.json cannot be replayed as a session. A row is revoked by
 * deleting it; "sign out everywhere" and a new password delete them all.
 *
 *   { id, h, userId, kind, label, created, lastUsed, exp }
 *
 * `id` is a short public handle for Settings (never the token, never its hash). `exp` is null for
 * a device. `lastUsed` is written at most once an hour, so a request does not cost a save.
 *
 * Pure functions over the db object; server.js saves db.json after a call that returns true or
 * changes rows. Wave 3 moves the rows as they are into a `core.sessions` table. */
import crypto from 'node:crypto';

export const TOKEN_PREFIX = 'fls_';
export const KINDS = ['browser', 'device'];
export const MAX_LABEL = 60;
export const MAX_SESSIONS = 50;
const TOUCH_MS = 3600000;
const DAY = 86400000;

const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const rows = db => (Array.isArray(db.sessions) ? db.sessions : (db.sessions = []));

export const cleanLabel = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_LABEL) : '');

/** Makes a session for `user` and returns { token, row }. A browser's lasts `days` from its last use. */
export function createSession(db, user, { kind = 'browser', label = '', days = 90, now = Date.now() } = {}) {
  if (!KINDS.includes(kind)) throw new Error('unknown session kind ' + kind);
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  const row = {
    id: 's_' + crypto.randomBytes(6).toString('hex'),
    h: sha(token), userId: user.id, kind, label: cleanLabel(label),
    created: now, lastUsed: now, exp: kind === 'browser' ? now + days * DAY : null
  };
  const list = rows(db);
  list.push(row);
  // A ceiling, so a script signing in in a loop cannot grow db.json without end: past it the
  // browser session used longest ago goes first, a device only when there are no browsers left.
  const mine = list.filter(r => r.userId === user.id);
  if (mine.length > MAX_SESSIONS) {
    const victim = mine.filter(r => r !== row).sort((a, b) => (a.kind === b.kind ? a.lastUsed - b.lastUsed : a.kind === 'browser' ? -1 : 1))[0];
    db.sessions = list.filter(r => r !== victim);
  }
  return { token, row };
}

/** The row a token stands for, or null: unknown, malformed or expired. Expired rows are dropped. */
export function findSession(db, token, now = Date.now()) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
  const h = sha(token);
  const row = rows(db).find(r => r.h === h);
  if (!row) return null;
  if (row.exp != null && row.exp <= now) {
    db.sessions = rows(db).filter(r => r !== row);
    return null;
  }
  return row;
}

/** Notes a use. Slides a browser's expiry. True when the row changed enough to be worth a save. */
export function touchSession(row, { days = 90, now = Date.now() } = {}) {
  if (now - (row.lastUsed || 0) < TOUCH_MS) return false;
  row.lastUsed = now;
  if (row.kind === 'browser') row.exp = now + days * DAY;
  return true;
}

/** What Settings lists: no hash, newest use first. `current` marks the caller's own. */
export function listSessions(db, userId, currentId = null) {
  return rows(db)
    .filter(r => r.userId === userId)
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))
    .map(r => ({ id: r.id, kind: r.kind, label: r.label || '', created: r.created, lastUsed: r.lastUsed, ...(r.id === currentId ? { current: true } : {}) }));
}

/** Removes one session of `userId` by its id. True when there was one. */
export function revokeSession(db, userId, id) {
  const before = rows(db).length;
  db.sessions = rows(db).filter(r => !(r.userId === userId && r.id === id));
  return db.sessions.length !== before;
}

/** Removes every session of `userId` but `keepId`. Returns how many went. */
export function revokeAllSessions(db, userId, keepId = null) {
  const before = rows(db).length;
  db.sessions = rows(db).filter(r => r.userId !== userId || r.id === keepId);
  return before - db.sessions.length;
}

/** Drops every expired browser session. True when any went. */
export function sweepSessions(db, now = Date.now()) {
  const before = rows(db).length;
  db.sessions = rows(db).filter(r => r.exp == null || r.exp > now);
  return db.sessions.length !== before;
}
