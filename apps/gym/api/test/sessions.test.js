/* sessions.js on its own: device idle expiry and token rotation (#100 item 3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, findSession, matchSession, rotateDevice, sweepSessions, touchSession } from '../sessions.js';

const DAY = 86400000;
const owner = { id: 'o1' };

test('a device unused past idleDays is signed out; one in use is not', () => {
  const db = { sessions: [] };
  const t0 = 1e12;
  const { token } = createSession(db, owner, { kind: 'device', label: 'Pixel', now: t0 });
  assert.ok(findSession(db, token, { now: t0 + 179 * DAY, idleDays: 180 }));
  const row = db.sessions[0];
  touchSession(row, { now: t0 + 179 * DAY });
  assert.ok(findSession(db, token, { now: t0 + 300 * DAY, idleDays: 180 }), 'used on day 179, so day 300 is fine');
  assert.equal(findSession(db, token, { now: t0 + 400 * DAY, idleDays: 180 }), null);
  assert.equal(db.sessions.length, 0, 'and the row is gone');
  // idleDays 0 keeps it for ever, and a browser is never idle-expired (it has its own expiry).
  const d2 = { sessions: [] };
  const dev = createSession(d2, owner, { kind: 'device', now: t0 }).token;
  assert.ok(findSession(d2, dev, { now: t0 + 1000 * DAY, idleDays: 0 }));
});

test('the sweep drops idle devices and expired browsers, and says which', () => {
  const db = { sessions: [] };
  const t0 = 1e12;
  createSession(db, owner, { kind: 'device', label: 'old phone', now: t0 });
  createSession(db, owner, { kind: 'device', label: 'new phone', now: t0 + 100 * DAY });
  createSession(db, owner, { kind: 'browser', days: 90, now: t0 });
  const gone = sweepSessions(db, { now: t0 + 200 * DAY, idleDays: 180 });
  assert.deepEqual(gone.map(r => r.label || r.kind).sort(), ['browser', 'old phone']);
  assert.deepEqual(db.sessions.map(r => r.label), ['new phone']);
});

test('a device token is replaced once it is rotateDays old; the old one works until the new one is used', () => {
  const db = { sessions: [] };
  const t0 = 1e12;
  const { token: old } = createSession(db, owner, { kind: 'device', now: t0 });
  const row = db.sessions[0];
  assert.equal(rotateDevice(row, { rotateDays: 30, now: t0 + 29 * DAY }), null, 'not yet');
  const lost = rotateDevice(row, { rotateDays: 30, now: t0 + 31 * DAY });
  assert.match(lost, /^fls_/);
  // The app never got that answer: the old token still works and is offered another.
  assert.deepEqual(matchSession(db, old, { now: t0 + 31 * DAY }), { row, next: false });
  const next = rotateDevice(row, { rotateDays: 30, now: t0 + 31 * DAY });
  assert.notEqual(next, lost);
  assert.equal(findSession(db, lost), null, 'only the latest offer counts');
  const used = matchSession(db, next, { now: t0 + 32 * DAY });
  assert.equal(used.next, true);
  assert.equal(row.rot, t0 + 32 * DAY);
  assert.equal(row.nh, undefined);
  assert.equal(findSession(db, old), null, 'the old token is done once the new one is used');
  assert.equal(matchSession(db, next).next, false);
  assert.equal(rotateDevice(row, { rotateDays: 30, now: t0 + 40 * DAY }), null, 'the clock starts again');
  // A browser is never rotated, and rotateDays 0 turns it off.
  createSession(db, owner, { kind: 'browser', now: t0 });
  assert.equal(rotateDevice(db.sessions[1], { rotateDays: 30, now: t0 + 99 * DAY }), null);
  assert.equal(rotateDevice(row, { rotateDays: 0, now: t0 + 999 * DAY }), null);
});
