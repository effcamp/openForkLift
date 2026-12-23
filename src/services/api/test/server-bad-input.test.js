/* A client's mistake is a 400 (or a 413), never a 500 with a stack trace in the log: unparseable
   or non-object JSON bodies, a body over the cap, and a rest-timer request without a usable `seconds` (QA C17, C19, C20). Real server.ts in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, recordsReady, flat, rpcPath } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');

// Same construction as server.ts makeSession(): payload `uid:exp:sv`, HMAC-SHA256 over SECRET.
function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return tokenFor(payload);
}
const UID = 'u_bad_1';
const authed = { Cookie: `gymsid=${mintSession(UID)}`, 'Content-Type': 'application/json' };
const anon = { 'Content-Type': 'application/json' };

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-bad-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: UID, name: 'One', created: new Date().toISOString(), admin: true, owner: true }], creds: [], subs: []
  })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080' }
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  // The boot line carries the port the listener bound, so it is both the address and the
  // readiness signal — see boundPort in helpers.mjs for why the test does not pick one.
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  await recordsReady(h.api, authed);
  // The boot line is fine; anything that looks like a stack frame after this is a defect.
  h.stackFrames = () => h.log.split('\n').filter(l => /^\s+at /.test(l)).length;
  return h;
}

const send = (h, method, p, headers, body) => fetch(`${h.api}${p}`, { method, headers, body });
const status = async (h, method, p, headers, body) => {
  const r = await send(h, method, p, headers, body);
  return { status: r.status, body: flat(await r.json()) };
};

test('malformed and non-object JSON bodies are a 400 with no stack trace, on every route', async t => {
  const h = await startServer(t);
  const bad = ['not json', '{bad', 'null', '"str"', '42', '[]'];
  const routes = [
    ['POST', '/api/register/password', anon],
    ['POST', '/api/login/password', anon],
    ['POST', '/api/login/device', anon],
    ['POST', rpcPath('sync.exchange'), authed],
    ['POST', '/api/trpc/push.restTimer', authed]
  ];
  for (const [method, p, headers] of routes) {
    for (const b of bad) {
      const r = await status(h, method, p, headers, b);
      assert.equal(r.status, 400, `${method} ${p} with body ${b}`);
      assert.equal(r.body.error, 'invalid json', `${method} ${p} with body ${b}`);
    }
  }
  // A field whose toString is not callable is valid JSON; String() on it used to throw.
  let r = await status(h, 'POST', '/api/register/password', anon, JSON.stringify({ name: 'x', password: { toString: 1 } }));
  assert.notEqual(r.status, 500);
  r = await status(h, 'POST', '/api/login/device', anon, JSON.stringify({ password: { toString: 1 }, label: { toString: 1 } }));
  assert.equal(r.status, 400);
  r = await status(h, 'POST', '/api/register/password', anon, JSON.stringify({ name: { toString: 1 } }));
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'name required');
  // Well-formed controls keep their own answers.
  r = await status(h, 'POST', '/api/register/password', anon, '{}');
  assert.deepEqual(r, { status: 400, body: { error: 'name required', code: 'missing' } });
  r = await status(h, 'POST', rpcPath('sync.exchange'), authed, JSON.stringify({ unit: 'kg', since: 0, edits: [] }));
  assert.equal(r.status, 200);
  // An empty body is still "no fields", as the routes that send none rely on. Last: it ends
  // the session.
  r = await status(h, 'POST', '/api/trpc/auth.logout', authed);
  assert.equal(r.status, 200);
  assert.equal(h.stackFrames(), 0, `stack traces in the log:\n${h.log}`);
  assert.doesNotMatch(h.log, /bad json|TypeError/);
});

// node's own http client, writing the whole body in one go on a keep-alive socket: the client
// the QA proxy (and any node-side caller) is, and the one that used to report a reset instead
// of the 413 when the server closed the socket under the still-running upload.
const rawPut = (h, agent, body) => new Promise((resolve, reject) => {
  const rq = http.request(`${h.api}${rpcPath('sync.exchange')}`, { method: 'POST', headers: authed, agent }, res => {
    let data = ''; res.on('data', d => data += d); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
  });
  rq.on('error', reject);
  rq.end(body);
});

test('a body over the 5 MiB cap is a 413 that every client gets to read, and nothing is written', async t => {
  const h = await startServer(t);
  const big = JSON.stringify({ unit: 'kg', since: 0, edits: [{ kind: 'setting', id: 'pad', at: 1, data: 'x'.repeat(6 * 1024 * 1024) }] });
  let r = await status(h, 'POST', rpcPath('sync.exchange'), authed, big);
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'body too large');
  assert.deepEqual((await status(h, 'POST', rpcPath('sync.exchange'), authed, JSON.stringify({ unit: 'kg', since: 0, edits: [] }))).body.records, [], 'nothing was written');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  for (let i = 0; i < 3; i++) {
    r = await rawPut(h, agent, big);
    assert.equal(r.status, 413, `node client, attempt ${i + 1}`);
  }
  // The same keep-alive socket, and the server as a whole, are still fine afterwards.
  r = await rawPut(h, agent, JSON.stringify({ unit: 'kg', since: 0, edits: [] }));
  assert.equal(r.status, 200);
  // Past twice the cap the upload is cut off rather than drained: the 413 may or may not
  // arrive, but the process must not be left reading, and must still serve.
  const huge = 'x'.repeat(11 * 1024 * 1024);
  await rawPut(h, new http.Agent(), huge).catch(() => {});
  r = await status(h, 'GET', '/api/health', {});
  assert.equal(r.status, 200);
  assert.equal(h.stackFrames(), 0, `stack traces in the log:\n${h.log}`);
});

test('push.restTimer: a missing or invalid `seconds` is a 400, never a 1-second timer', async t => {
  const h = await startServer(t);
  const post = b => status(h, 'POST', '/api/trpc/push.restTimer', authed, b);
  for (const b of ['{}', '{"seconds":"abc"}', '{"seconds":0}', '{"seconds":-5}', '{"seconds":null}', '{"seconds":0.4}', '{"seconds":"90"}', '{"seconds":{"valueOf":1}}', '{"seconds":[90]}']) {
    const r = await post(b);
    assert.equal(r.status, 400, `body ${b}`);
  }
  for (const b of ['{"seconds":90}', '{"seconds":1}', '{"seconds":99999}']) {
    const r = await post(b);
    assert.deepEqual(r, { status: 200, body: { ok: true } }, `body ${b}`);
  }
  assert.equal(h.stackFrames(), 0, `stack traces in the log:\n${h.log}`);
});
