/* auth.ts on a database of its own (the run's Postgres): Better Auth with our argon2id, the token
   hashed at rest, the sessions from core.sessions carried over, and an ended session refused at
   once despite the lookup cache. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { databaseFor } from '@forklift/test-postgres/fresh-db';
import { openDb, migrate } from '@forklift/db';
import { createAuth } from '../auth.ts';
import { hashPassword, verifyPassword } from '../password.ts';

const PW = 'correct horse battery 1';
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
let db, A;
before(async () => {
  const url = databaseFor(path.join(os.tmpdir(), 'auth-test-' + process.pid));
  const { default: pg } = await import('pg');
  const admin = new pg.Client({ connectionString: process.env.FORKLIFT_TEST_PG });
  await admin.connect();
  await admin.query(`create database "${new URL(url).pathname.slice(1)}"`);
  await admin.end();
  db = openDb(url);
  await migrate(db);
  A = createAuth({ db, secret: 'test', sessionDays: 90, deviceIdleDays: 180, maxSessions: 3, hash: hashPassword, verify: verifyPassword, maxPasswordLength: 1024 });
  await A.syncUsers([{ id: 'o1', name: 'Olga', pw: { h: await hashPassword(PW) } }]);
});
after(() => db?.$client.end());

void test('the stored hash signs in as it is; a wrong password makes nothing', async () => {
  assert.equal(await A.signIn('o1', 'wrong wrong wrong', { kind: 'browser', label: '' }), null);
  const s = await A.signIn('o1', PW, { kind: 'browser', label: 'Chrome' });
  assert.ok(s.token);
  assert.deepEqual([(await A.find(s.token)).id, (await A.find(s.token)).label], [s.session.id, 'Chrome']);
  // A second sync changes nothing: Better Auth's hash is the one that counts.
  const again = await A.syncUsers([{ id: 'o1', name: 'Olga', pw: { h: 'something else' } }]);
  assert.match(again.get('o1'), /^\$argon2id\$/);
});

void test('the database holds the token\'s hash, never the token, and the hash opens nothing', async () => {
  const s = await A.signIn('o1', PW, { kind: 'device', label: 'Pixel 9' });
  const [row] = await db.$client`select token, kind, label from core.auth_session where id = ${s.session.id}`;
  assert.deepEqual(row, { token: sha(s.token), kind: 'device', label: 'Pixel 9' });
  assert.equal(await A.find(row.token), null);
});

void test('a session from core.sessions keeps working; an expired one is left behind', async () => {
  const live = 'fls_live', gone = 'fls_gone', now = Date.now();
  assert.equal(await A.importSessions([
    { id: 'sLive', h: sha(live), userId: 'o1', kind: 'browser', label: 'Firefox', created: now - 1000, lastUsed: now - 1000, exp: now + 86400000 },
    { id: 'sGone', h: sha(gone), userId: 'o1', kind: 'browser', label: 'Old', created: now - 1000, lastUsed: now - 1000, exp: now - 1 },
    { id: 'sNobody', h: sha('x'), userId: 'nobody', kind: 'browser', exp: now + 1000 }
  ]), 1);
  assert.equal((await A.find(live)).id, 'sLive');
  assert.equal(await A.find(gone), null);
});

void test('revoke, revokeAll and a new password end sessions at once, cache or not', async () => {
  const a = await A.signIn('o1', PW, { kind: 'browser', label: 'a' });
  const b = await A.signIn('o1', PW, { kind: 'device', label: 'b' });
  assert.ok(await A.find(a.token)); assert.ok(await A.find(b.token)); // both cached now
  assert.ok(await A.revoke('o1', b.session.id));
  assert.equal(await A.find(b.token), null);
  assert.equal(await A.revoke('o2', a.session.id), null, 'not another account\'s');
  await A.revokeAll('o1', a.session.id);
  assert.ok(await A.find(a.token), 'the one kept');
  await A.setPassword('o1', await hashPassword('another long passphrase 2'));
  assert.equal(await A.signIn('o1', PW, { kind: 'browser', label: '' }), null);
  await A.revokeAll('o1');
  assert.equal(await A.find(a.token), null);
});

void test('past maxSessions the least recently used go, browsers before the phone', async () => {
  const phone = await A.signIn('o1', 'another long passphrase 2', { kind: 'device', label: 'phone' });
  for (let i = 0; i < 4; i++) await A.signIn('o1', 'another long passphrase 2', { kind: 'browser', label: 'n' + i });
  await A.cap('o1');
  assert.deepEqual((await A.list('o1', null)).map(s => s.label), ['n3', 'n2', 'phone']);
  assert.ok(await A.find(phone.token));
});

void test('a phone expires DEVICE_IDLE_DAYS after its last use, even when that is shorter than a browser\'s', async () => {
  const B = createAuth({ db, secret: 'test', sessionDays: 90, deviceIdleDays: 30, maxSessions: 50, hash: hashPassword, verify: verifyPassword, maxPasswordLength: 1024 });
  const p = await B.signIn('o1', 'another long passphrase 2', { kind: 'device', label: 'p' });
  const days = (await B.find(p.token)).expiresAt - Date.now();
  assert.ok(Math.abs(days - 30 * 86400000) < 3600000, String(days / 86400000));
});
