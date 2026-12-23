/* /api/trpc (src/services/api/trpc/), against the real server.ts in a child: the procedures answer, refuse with
   the operations' own status, message and code, keep the origin check on mutations, and never hand
   a stack trace or an internal message out. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONTRACT } from '@forklift/contract/breaking';
import { boundPort, tokenFor, withSessions, recordsReady, rpcPath } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const USERS = [
  { id: 'u_r_1', name: 'One', created: new Date().toISOString(), admin: true },
  { id: 'u_r_2', name: 'Two', created: new Date().toISOString() }
];

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-trpc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: USERS, creds: [], subs: [] })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', ...env }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.api, page('u_r_1'));
  // A query: GET with the input in the URL. A mutation: POST with a JSON body.
  h.query = async (proc, input, headers = {}) => {
    const q = input === undefined ? '' : '&input=' + encodeURIComponent(JSON.stringify(input));
    const r = await fetch(h.api + rpcPath(proc) + q, { headers });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  h.mutate = async (proc, input, headers = {}) => {
    const r = await fetch(h.api + rpcPath(proc), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: input === undefined ? undefined : JSON.stringify(input)
    });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  return h;
}
const page = uid => ({ Cookie: `gymsid=${tokenFor(`${uid}:${Date.now() + 86400000}`)}`, 'Sec-Fetch-Site': 'same-origin' });
const bearer = tok => ({ Authorization: 'Bearer ' + tok });
const data = r => r.body.result.data;

void test('each query answers a signed-in browser, and none is cached', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const read = async (proc, input) => {
    const r = await h.query(proc, input, me);
    assert.equal(r.status, 200, proc);
    assert.equal(r.headers.get('cache-control'), 'no-store', proc);
    return data(r);
  };
  assert.equal((await read('system.config')).signed_in, true);
  assert.equal((await read('auth.me')).user.name, 'One');
  assert.equal((await read('account.sessions')).sessions.filter(s => s.current).length, 1);
  assert.deepEqual(await read('account.signins'), { signins: [] });
  assert.deepEqual(await read('account.password'), { set: false, setAt: null, name: 'One' });
  assert.deepEqual((await read('tokens.list')).tokens, []);
  assert.match((await read('push.publicKey')).key, /^[\w-]{80,}$/);
  assert.deepEqual(await read('push.status', { endpoint: 'x' }), { subscribed: false });
});

void test('the REST routes the procedures replaced are gone', async t => {
  const h = await startServer(t);
  for (const [method, p] of [
    ['GET', '/api/config'], ['GET', '/api/me'], ['POST', '/api/logout'], ['GET', '/api/gym/sync'], ['POST', '/api/gym/sync'],
    ['GET', '/api/tokens'], ['GET', '/api/token/data'], ['PUT', '/api/token/data'], ['POST', '/api/push/subscribe'], ['POST', '/api/activity']
  ]) {
    const r = await fetch(h.api + p, { method, headers: page('u_r_1') });
    assert.equal(r.status, 404, `${method} ${p}`);
  }
});

void test('a signed-out call is a 401 with its message, and nothing about the server leaks', async t => {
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

void test('sync: pull and push a record comes back as it was sent, the owner only', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const pull0 = data(await h.query('sync.pull', { since: 0 }, me));
  const pushed = await h.mutate('sync.push', {
    changes: [{ opId: 'op-trpc-1', kind: 'workout', id: 'w1', baseVersion: 0, at: Date.now(), data: { id: 'w1', d: '2026-12-01', name: 'Legs', entries: [] } }]
  }, me);
  assert.equal(pushed.status, 200, JSON.stringify(pushed.body));
  assert.equal(data(pushed).results[0].status, 'ok');
  const pulled = data(await h.query('sync.pull', { since: pull0.cursor }, me));
  assert.deepEqual(pulled.records.map(r => [r.kind, r.id, r.data.name]), [['workout', 'w1', 'Legs']]);

  // The operation's own refusal.
  const other = await h.query('sync.pull', { since: 0 }, page('u_r_2'));
  assert.equal(other.status, 403);
  assert.equal(other.body.error.message, 'only the owner has records');
  // The schema's refusal names the field.
  const bad = await h.query('sync.pull', { since: -1 }, me);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.message, 'invalid input');
  assert.deepEqual(bad.body.error.data.issues.map(i => i.path), [['since']]);
  const many = await h.mutate('sync.push', { changes: Array.from({ length: 501 }, () => ({})) }, me);
  assert.equal(many.status, 400);

  // The owner's push may come gzipped.
  const body = zlib.gzipSync(JSON.stringify({ changes: [] }));
  const gz = await fetch(`${h.api}${rpcPath('sync.push')}`, { method: 'POST', headers: { ...me, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body });
  assert.equal(gz.status, 200);
});

void test('a mutation from another site is refused before any procedure runs', async t => {
  const h = await startServer(t);
  const r = await h.mutate('auth.logoutAll', undefined, { ...page('u_r_1'), 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'origin-mismatch');
  assert.equal((await h.query('auth.me', undefined, page('u_r_1'))).status, 200, 'still signed in');
  // A form post (no JSON) never reaches tRPC either.
  const form = await fetch(`${h.api}/api/trpc/auth.logoutAll`, { method: 'POST', headers: { ...page('u_r_1'), 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(form.status, 415);
});

void test('tokens: made with a session, refused with their codes, and read with the token', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const none = await h.mutate('tokens.create', { scopes: {} }, me);
  assert.equal(none.status, 400);
  assert.equal(none.body.error.data.appCode, 'nothing-granted');
  const made = data(await h.mutate('tokens.create', { name: 'Claude', scopes: { workouts: 'view', plans: 'apply' }, days: 30 }, me));
  assert.match(made.token, /^ogt_/);

  const who = await h.query('tokenData.me', undefined, bearer(made.token));
  assert.equal(who.status, 200);
  assert.equal(data(who).user.id, 'u_r_1');
  assert.equal(data(who).token.scopes.plans, 'apply');
  // A session is never a token.
  const asSession = await h.query('tokenData.me', undefined, me);
  assert.equal(asSession.status, 401);
  assert.equal(asSession.body.error.data.appCode, 'token-invalid');
  assert.equal(asSession.headers.get('www-authenticate'), 'Bearer error="invalid_token"');

  // A write over a stale revision is a 409, with the current state in `extra`.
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

void test('a throttled procedure answers 429 with Retry-After and its code', async t => {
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

void test('a body the API refuses is a tRPC error with its status', async t => {
  const h = await startServer(t);
  const r = await fetch(`${h.api}${rpcPath('sync.push')}`, {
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

void test('a scoped token writes over tRPC whatever origin headers come with it', async t => {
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
  const push = headers => fetch(`${h.api}${rpcPath('sync.push')}`, {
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

void test('the exercise catalogue (#252): its version, the list and the texts, without signing in', async t => {
  const h = await startServer(t);
  const { BUILT_IN_VERSION } = await import('@forklift/exercise-catalogue');
  const v = await h.query('exercises.version');
  assert.equal(v.status, 200);
  assert.deepEqual(data(v), BUILT_IN_VERSION);
  const c = await h.query('exercises.catalogue');
  assert.equal(c.status, 200);
  assert.equal(data(c).version, BUILT_IN_VERSION.version);
  assert.ok(data(c).exercises.length > 1000);
  assert.ok(data(c).exercises.every(e => typeof e.id === 'string' && typeof e.n === 'string'));
  assert.equal(typeof data(c).alias, 'object');
  assert.equal(typeof data(c).muscles, 'object');
  const x = await h.query('exercises.texts');
  assert.equal(x.status, 200);
  assert.equal(data(x).serial, BUILT_IN_VERSION.serial);
  assert.ok(Object.keys(data(x).steps).length > 1000);
});

void test('reports.send keeps the owner’s problem report, and nobody else’s', async t => {
  const h = await startServer(t);
  const report = { id: 'bbbbbbbb-1', at: 1, when: 'now', route: '/food', info: { App: 'x' }, trail: ['a'] };
  assert.equal((await h.mutate('reports.send', report, { 'Sec-Fetch-Site': 'same-origin' })).status, 401);
  assert.equal((await h.mutate('reports.send', report, page('u_r_2'))).status, 403);
  assert.deepEqual(data(await h.mutate('reports.send', report, page('u_r_1'))), { ok: true });
  assert.deepEqual(data(await h.query('reports.status', undefined, page('u_r_1'))), { repo: null, waiting: 1, problem: null });
  // Read back with a token, and only with one that holds `reports`.
  const bearer = async scopes => ({ Authorization: 'Bearer ' + data(await h.mutate('tokens.create', { name: 'x', scopes }, page('u_r_1'))).token });
  const other = await bearer({ workouts: 'apply', nutrition: 'apply', notes: 'view' });
  assert.equal((await h.query('tokenReports.list', {}, other)).status, 403);
  assert.equal((await h.query('tokenReports.get', { id: report.id }, other)).status, 403);
  assert.equal((await h.query('tokenReports.list', {}, page('u_r_1'))).status, 401);
  const see = await bearer({ reports: 'view' });
  assert.deepEqual(data(await h.query('tokenReports.list', {}, see)).reports.map(r => r.id), [report.id]);
  assert.deepEqual(data(await h.query('tokenReports.get', { id: report.id }, see)).trail, ['a']);
  assert.equal((await h.mutate('tokenReports.close', { id: report.id, note: 'done' }, see)).status, 403);
  const close = await bearer({ reports: 'apply' });
  assert.deepEqual(data(await h.mutate('tokenReports.close', { id: report.id, note: 'done' }, close)), { ok: true });
  assert.deepEqual(data(await h.query('tokenReports.list', {}, see)).reports, []);
});

void test('usage.add keeps the owner’s counts when the server counts, and a token with reports reads them', async t => {
  const day = new Date().toISOString().slice(0, 10);
  const sent = { client: 'app', counts: [{ day, screen: '/food', name: '', count: 2 }, { day, screen: '/food', name: 'Track', count: 1 }] };
  const off = await startServer(t);
  const on = await startServer(t, { USAGE_STATS: 'true' });
  for (const [h, counting] of [[off, false], [on, true]]) {
    const me = page('u_r_1');
    const bearer = async scopes => ({ Authorization: 'Bearer ' + data(await h.mutate('tokens.create', { name: 'x', scopes }, me)).token });
    assert.equal(data(await h.query('system.config')).usage_stats, undefined);
    assert.equal(data(await h.query('system.config', undefined, me)).usage_stats, counting || undefined);
    assert.equal((await h.mutate('usage.add', sent, { 'Sec-Fetch-Site': 'same-origin' })).status, 401);
    assert.equal((await h.mutate('usage.add', sent, page('u_r_2'))).status, 403);
    assert.equal((await h.mutate('usage.add', { ...sent, counts: [{ day: 'today', screen: '/food', name: '', count: 1 }] }, me)).status, 400);
    assert.deepEqual(data(await h.mutate('usage.add', sent, me)), { ok: true });
    assert.equal((await h.query('tokenReports.usage', {}, await bearer({ workouts: 'apply' }))).status, 403);
    const seen = data(await h.query('tokenReports.usage', {}, await bearer({ reports: 'view' })));
    assert.equal(seen.on, counting);
    assert.deepEqual(seen.screens.map(x => [x.screen, x.app]), counting ? [['/food', 2]] : []);
    assert.deepEqual(seen.buttons.map(x => [x.name, x.app]), counting ? [['Track', 1]] : []);
  }
});

void test('an app of another contract does not sync or change food, and everything else answers', async t => {
  const h = await startServer(t);
  const me = page('u_r_1');
  const other = CONTRACT + 1;
  for (const r of [
    await h.query(`sync.pull?contract=${other}`, undefined, me),
    await h.mutate(`sync.push?contract=${other}`, { changes: [] }, me),
    await h.mutate(`food.diary.remove?contract=${other}`, { id: crypto.randomUUID() }, me)
  ]) {
    assert.equal(r.status, 503, 'what every app takes as "later"');
    assert.equal(r.body.error.data.appCode, 'contract');
    assert.deepEqual(r.body.error.data.extra, { contract: CONTRACT });
  }
  const input = encodeURIComponent(JSON.stringify({ since: 0 }));
  assert.equal((await h.query(`sync.pull?contract=${CONTRACT}&input=${input}`, undefined, me)).status, 200);
  if (CONTRACT === 0) assert.equal((await h.query('sync.pull', { since: 0 }, me)).status, 200, 'an app from before this says nothing');
  for (const p of ['system.config', 'auth.me', 'account.sessions']) assert.equal((await h.query(`${p}?contract=${other}`, undefined, me)).status, 200, p);
});
