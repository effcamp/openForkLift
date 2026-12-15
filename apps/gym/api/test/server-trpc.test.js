/* /api/trpc (api/trpc/), against the real server.ts in a child: the procedures answer what their
   REST routes answer, refuse what those refuse with the same status, message and code, keep the
   origin check on mutations, and never hand a stack trace or an internal message out. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, recordsReady } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const USERS = [
  { id: 'u_r_1', name: 'One', created: new Date().toISOString() },
  { id: 'u_r_2', name: 'Two', created: new Date().toISOString() }
];

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-trpc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: USERS, creds: [], subs: [] })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', ADMIN_UIDS: 'u_r_1', ...env }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.api, page('u_r_1'));
  // A query: GET with the input in the URL. A mutation: POST with a JSON body.
  h.query = async (proc, input, headers = {}) => {
    const q = input === undefined ? '' : '?input=' + encodeURIComponent(JSON.stringify(input));
    const r = await fetch(`${h.api}/api/trpc/${proc}${q}`, { headers });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  h.mutate = async (proc, input, headers = {}) => {
    const r = await fetch(`${h.api}/api/trpc/${proc}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: input === undefined ? undefined : JSON.stringify(input)
    });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  h.rest = async (method, p, { headers = {}, body } = {}) => {
    const r = await fetch(h.api + p, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return h;
}
const page = uid => ({ Cookie: `gymsid=${tokenFor(`${uid}:${Date.now() + 86400000}`)}`, 'Sec-Fetch-Site': 'same-origin' });
const bearer = tok => ({ Authorization: 'Bearer ' + tok });
const data = r => r.body.result.data;

void test('queries answer what their REST routes answer', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  for (const [proc, route, input] of [
    ['system.config', '/api/config'],
    ['auth.me', '/api/me'],
    ['account.sessions', '/api/sessions'],
    ['account.password', '/api/account/password'],
    ['tokens.list', '/api/tokens'],
    ['push.publicKey', '/api/push/public-key'],
    ['nudge.check', '/api/nudge-check?date=2026-12-01', { date: '2026-12-01' }],
    ['push.status', '/api/push/status?endpoint=x', { endpoint: 'x' }]
  ]) {
    const a = await h.query(proc, input, me);
    const b = await h.rest('GET', route, { headers: me });
    assert.equal(a.status, 200, proc);
    assert.deepEqual(data(a), b.body, proc);
    assert.equal(a.headers.get('cache-control'), 'no-store', proc);
  }
  const health = await h.query('system.health');
  assert.deepEqual(data(health), { ok: true, users: 2, writable: true });
});

void test('a signed-out call is a 401 with the REST message, and nothing about the server leaks', async t => {
  const h = await startServer(t);
  const r = await h.query('auth.me');
  assert.equal(r.status, 401);
  assert.equal(r.body.error.message, 'not signed in');
  assert.equal(r.body.error.data.code, 'UNAUTHORIZED');
  assert.equal(r.body.error.data.stack, undefined, 'no stack trace');
  assert.equal((await h.query('nope.nothing')).status, 404);
  // The sign-in screen's own call works signed out.
  assert.equal(data(await h.query('system.config')).signed_in, false);
});

void test('sync: pull and push through tRPC, the same records as REST, the owner only', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const pull0 = data(await h.query('sync.pull', { since: 0 }, me));
  const pushed = await h.mutate('sync.push', {
    changes: [{ opId: 'op-trpc-1', kind: 'workout', id: 'w1', baseVersion: 0, at: Date.now(), data: { id: 'w1', d: '2026-12-01', name: 'Legs', entries: [] } }]
  }, me);
  assert.equal(pushed.status, 200, JSON.stringify(pushed.body));
  assert.equal(data(pushed).results[0].status, 'ok');
  const viaTrpc = data(await h.query('sync.pull', { since: pull0.cursor }, me));
  const viaRest = (await h.rest('GET', `/api/gym/sync?since=${pull0.cursor}`, { headers: me })).body;
  assert.deepEqual(viaTrpc.records, viaRest.records);
  assert.equal(viaTrpc.records[0].id, 'w1');

  // The REST route's own refusals, with its code.
  const other = await h.query('sync.pull', { since: 0 }, page('u_r_2'));
  assert.equal(other.status, 403);
  assert.equal(other.body.error.message, 'only the owner has records');
  // The schema refuses what the REST route refuses, field by field.
  const bad = await h.query('sync.pull', { since: -1 }, me);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.message, 'invalid input');
  assert.deepEqual(bad.body.error.data.issues.map(i => i.path), [['since']]);
  const many = await h.mutate('sync.push', { changes: Array.from({ length: 501 }, () => ({})) }, me);
  assert.equal(many.status, 400);

  // The owner's push may come gzipped, as the phone's REST push does.
  const body = zlib.gzipSync(JSON.stringify({ changes: [] }));
  const gz = await fetch(`${h.api}/api/trpc/sync.push`, { method: 'POST', headers: { ...me, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body });
  assert.equal(gz.status, 200);
});

void test('a mutation from another site is refused before any procedure runs, as REST is', async t => {
  const h = await startServer(t);
  const r = await h.mutate('auth.logoutAll', undefined, { ...page('u_r_1'), 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'origin-mismatch');
  assert.equal((await h.query('auth.me', undefined, page('u_r_1'))).status, 200, 'still signed in');
  // A form post (no JSON) never reaches tRPC either.
  const form = await fetch(`${h.api}/api/trpc/auth.logoutAll`, { method: 'POST', headers: { ...page('u_r_1'), 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(form.status, 415);
});

void test('tokens: made with a session, refused with the REST codes, and read with the token', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const none = await h.mutate('tokens.create', { scopes: {} }, me);
  assert.equal(none.status, 400);
  assert.equal(none.body.error.data.appCode, 'nothing-granted');
  const made = data(await h.mutate('tokens.create', { name: 'Claude', scopes: { workouts: 'view', plans: 'apply' }, days: 30 }, me));
  assert.match(made.token, /^ogt_/);

  const who = await h.query('tokenData.me', undefined, bearer(made.token));
  assert.equal(who.status, 200);
  assert.deepEqual(data(who), (await h.rest('GET', '/api/token/me', { headers: bearer(made.token) })).body);
  // A session is never a token.
  const asSession = await h.query('tokenData.me', undefined, me);
  assert.equal(asSession.status, 401);
  assert.equal(asSession.body.error.data.appCode, 'token-invalid');
  assert.equal(asSession.headers.get('www-authenticate'), 'Bearer error="invalid_token"');

  // A write over a stale revision is the REST route's 409, with the current state in `extra`.
  await h.mutate('sync.push', {
    changes: [{ opId: 'op-trpc-2', kind: 'routine', id: 'r1', baseVersion: 0, at: Date.now(), data: { id: 'r1', name: 'Push', ex: [] } }]
  }, me);
  const read = data(await h.query('tokenData.get', undefined, bearer(made.token)));
  const stale = await h.mutate('tokenData.put', { state: { routines: [] }, baseRev: read.rev + 1000 }, bearer(made.token));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.data.extra.rev, read.rev);
  assert.ok(stale.body.error.data.extra.state);
  const wrote = await h.mutate('tokenData.put', { state: { routines: [] }, baseRev: read.rev }, bearer(made.token));
  assert.equal(wrote.status, 200, JSON.stringify(wrote.body));

  const gone = data(await h.mutate('tokens.revoke', { id: made.id }, me));
  assert.equal(gone.revoked, 1);
  assert.equal((await h.query('tokenData.me', undefined, bearer(made.token))).status, 401);
});

void test('a throttled procedure answers 429 with Retry-After and the REST code', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  let last;
  for (let i = 0; i < 61; i++) last = await h.mutate('push.restTimer', { seconds: 90 }, me);
  assert.equal(last.status, 429);
  assert.equal(last.body.error.data.appCode, 'locked');
  assert.ok(+last.headers.get('retry-after') > 0);
  assert.ok(last.body.error.data.extra.retryAfter > 0);
});

void test('a batch calls several procedures in one request', async t => {
  const h = await startServer(t);
  const r = await fetch(`${h.api}/api/trpc/system.config,auth.me?batch=1&input=${encodeURIComponent('{}')}`, { headers: page('u_r_1') });
  assert.equal(r.status, 200);
  const [config, me] = await r.json();
  assert.equal(config.result.data.signed_in, true);
  assert.equal(me.result.data.user.id, 'u_r_1');
});

void test('logout ends the session and clears the cookie', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const r = await h.mutate('auth.logout', undefined, me);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie') || '', /gymsid=;/);
  assert.equal((await h.query('auth.me', undefined, me)).status, 401);
});

void test('a batch looks the session up per call: a call after a logout in it is signed out', async t => {
  const h = await startServer(t);
  const r = await fetch(`${h.api}/api/trpc/auth.logoutAll,account.revokeSession?batch=1`, {
    method: 'POST', headers: { ...page('u_r_1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ 1: { id: 'anything' } })
  });
  const [out, after] = await r.json();
  assert.equal(out.result.data.ok, true);
  assert.equal(after.error.data.httpStatus, 401);
});

void test('a streamed batch is answered whole, so a logout still clears the cookie', async t => {
  const h = await startServer(t);
  const r = await h.mutate('auth.logout', undefined, { ...page('u_r_1'), 'trpc-accept': 'application/jsonl' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie') || '', /gymsid=;/);
});

void test('a body the API refuses is a tRPC error with the REST status', async t => {
  const h = await startServer(t);
  const r = await fetch(`${h.api}/api/trpc/sync.push`, {
    method: 'POST', headers: { ...page('u_r_1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ changes: [], pad: 'x'.repeat(6 * 1024 * 1024) })
  });
  assert.equal(r.status, 413);
  const body = await r.json();
  assert.equal(body.error.message, 'body too large');
  assert.equal(body.error.data.code, 'PAYLOAD_TOO_LARGE');
});

void test('sync.push: one malformed change is marked invalid, the others still land', async t => {
  const h = await startServer(t);
  const r = await h.mutate('sync.push', {
    changes: [
      { opId: 'op-bad', kind: 'workout', id: 'w9', baseVersion: -1, at: Date.now() },
      { opId: 'op-good', kind: 'workout', id: 'w8', baseVersion: 0, at: Date.now(), data: { id: 'w8', d: '2026-12-02', entries: [] } }
    ]
  }, page('u_r_1'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(data(r).results.map(x => x.status), ['invalid', 'ok']);
});

void test('a scoped token writes over tRPC whatever origin headers come with it, as over PUT /api/token/data', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const made = data(await h.mutate('tokens.create', { scopes: { plans: 'apply' } }, me));
  await h.mutate('sync.push', { changes: [{ opId: 'op-r', kind: 'routine', id: 'r1', baseVersion: 0, at: Date.now(), data: { id: 'r1', name: 'Push', ex: [] } }] }, me);
  const read = data(await h.query('tokenData.get', undefined, bearer(made.token)));
  const w = await h.mutate('tokenData.put', { state: { routines: [] }, baseRev: read.rev }, { ...bearer(made.token), Origin: 'https://elsewhere.example.com' });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  // Anything else in the same request keeps the origin check.
  const mixed = await fetch(`${h.api}/api/trpc/tokenData.put,auth.logoutAll?batch=1`, {
    method: 'POST', headers: { ...me, ...bearer(made.token), 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(mixed.status, 403);
  // Nor does an encoded comma hide it: tRPC decodes the path before it splits the batch.
  const hidden = await fetch(`${h.api}/api/trpc/tokenData.put%2Cauth.logoutAll?batch=1`, {
    method: 'POST', headers: { ...me, 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(hidden.status, 403);
  assert.equal((await h.query('auth.me', undefined, me)).status, 200, 'still signed in');
});

void test('a gzipped push without the owner\'s session is a 401 or a 403, not a body error', async t => {
  const h = await startServer(t);
  const body = zlib.gzipSync(JSON.stringify({ changes: [] }));
  const push = headers => fetch(`${h.api}/api/trpc/sync.push`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Sec-Fetch-Site': 'same-origin', ...headers }, body
  });
  const out = await push({});
  assert.equal(out.status, 401);
  assert.equal((await out.json()).error.message, 'not signed in');
  assert.equal((await push(page('u_r_2'))).status, 403);
});

void test('revoking a token with an empty id is refused, and revokes nothing', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  await h.mutate('tokens.create', { scopes: { plans: 'view' } }, me);
  assert.equal((await h.mutate('tokens.revoke', { id: '' }, me)).status, 400);
  assert.equal(data(await h.query('tokens.list', undefined, me)).tokens.length, 1);
});
