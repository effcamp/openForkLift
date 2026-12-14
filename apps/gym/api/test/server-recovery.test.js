/* Recovery codes (#584): for the owner who lost every way in. The server's own command makes one
   (recover.js, through the local admin socket); the admin dashboard that could make them is gone
   with the multi-user cut. The owner redeems it like a device link: the device gets a new passkey
   and is signed in. One-time, a day, hashed at rest, wrong codes counted against the address. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashLinkCode } from '../device-link.js';
import { MAX_PASSKEYS } from '../passkeys-store.js';
import { boundPort } from './helpers.mjs';
import { softPasskey, ORIGIN } from './soft-passkey.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mintSession = (uid, sv = 0) => {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

async function startServer(t, { env = {}, users = [], creds = [] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-rec-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds, subs: [] }));
  // Password sign-in OFF: recovery has to work without it.
  const childEnv = { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', PASSWORD_LOGIN: '', TRUST_PROXY: '1', ADMIN_UIDS: '', AUDIT_LOG: '1', ...env };
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv });
  const h = { api: '', log: '', dataDir, env: childEnv, child };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.req = async (method, p, { body, cookie, ip = '198.51.100.1' } = {}) => {
    const r = await fetch(`${h.api}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const setCookie = r.headers.getSetCookie().find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: await r.json(), cookie: setCookie ? setCookie.split(';')[0] : null };
  };
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  h.audit = () => { try { return fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  // The server's own command, run the way `docker compose exec api node recover.js` runs it.
  h.cli = (...args) => new Promise(resolve => execFile(process.execPath, ['recover.js', ...args], { cwd: API, env: childEnv }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout, err: stderr })));
  return h;
}
const user = (id, name, extra = {}) => ({ id, name, created: new Date().toISOString(), ...extra });
const OWNER = user('o1', 'Olga', { admin: true, owner: true });
const ADMIN = user('a1', 'Arne', { admin: true });
const ANA = user('u1', 'Ana');

// A recovery code from the server's own command, for a profile named.
async function makeCode(h, ...args) {
  const r = await h.cli(...args);
  assert.equal(r.code, 0, r.err);
  const code = r.out.match(/[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}/)?.[0];
  assert.ok(code, r.out);
  return { code, out: r.out };
}

async function redeem(h, code, fresh, ip = '198.51.100.9', name = 'New phone') {
  const opt = await h.req('POST', '/api/device-link/options', { body: { code }, ip });
  if (opt.status !== 200) return { opt };
  const done = await h.req('POST', '/api/device-link/verify', { body: { code, cid: opt.body.cid, credential: fresh.attestation(opt.body.options.challenge), name }, ip });
  return { opt, done };
}

test('a recovery code on an instance without password sign-in adds a passkey once and signs the device in', async t => {
  const lost = softPasskey(), fresh = softPasskey();
  const h = await startServer(t, { users: [OWNER], creds: [lost.row('o1')] });
  const { code } = await makeCode(h, 'Olga');
  assert.match(code, CODE);
  const link = h.db().deviceLinks[0];
  assert.ok(link.exp > Date.now() + 23 * 3600000 && link.exp <= Date.now() + 24 * 3600000);
  // Kept only as a hash, marked as a recovery code made by the server.
  const raw = fs.readFileSync(path.join(h.dataDir, 'db.json'), 'utf8');
  assert.doesNotMatch(raw, new RegExp(code.replace(/-/g, '')));
  assert.deepEqual(h.db().deviceLinks.map(l => [l.userId, l.h, l.kind, l.by]), [['o1', hashLinkCode(code), 'recovery', 'server']]);
  // Every session of the profile ends.
  assert.equal((await h.req('GET', '/api/me', { cookie: mintSession('o1') })).status, 401);

  const { opt, done } = await redeem(h, code.toLowerCase().replace(/-/g, ' '), fresh);
  assert.equal(opt.body.recovery, true);
  assert.equal(opt.body.name, 'Olga');
  assert.equal(done.status, 200);
  assert.equal(done.body.user.id, 'o1');
  assert.ok(done.cookie, 'signed in');
  assert.deepEqual(h.db().creds.filter(c => c.userId === 'o1').map(c => c.id).sort(), [lost.id, fresh.id].sort());
  assert.ok(h.audit().some(e => e.ev === 'auth.recovery.ok' && e.uid === 'o1'));
  assert.equal(h.db().deviceLinks.length, 0, 'burned');
  assert.equal((await redeem(h, code, softPasskey())).opt.body.code, 'link-invalid', 'once only');
});

test('a wrong code says nothing about anyone, and counts against the address', async t => {
  const h = await startServer(t, { users: [OWNER] });
  await makeCode(h, 'Olga');
  const ip = '198.51.100.77';
  const statuses = [];
  for (let i = 0; i < 22; i++) statuses.push((await h.req('POST', '/api/device-link/options', { body: { code: 'AAAA-AAAA-AAA' + (i % 9 + 2) }, ip })).status);
  assert.deepEqual([...new Set(statuses.slice(0, 20))], [400]);
  assert.equal(statuses.at(-1), 429, 'the address is paused');
  const one = await h.req('POST', '/api/device-link/options', { body: { code: 'BBBB-BBBB-BBBB' }, ip: '198.51.100.78' });
  assert.deepEqual(one.body, { error: 'that code is wrong, used or expired', code: 'link-invalid' });
});

test('a profile full of passkeys still gets back in: the one used longest ago makes room', async t => {
  const keys = Array.from({ length: MAX_PASSKEYS }, () => softPasskey());
  const rows = keys.map((k, i) => k.row('o1', { name: 'Key ' + i, lastUsed: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
  const h = await startServer(t, { users: [OWNER], creds: rows });
  const { code } = await makeCode(h, 'Olga');
  const fresh = softPasskey();
  const { opt, done } = await redeem(h, code, fresh);
  assert.equal(opt.status, 200);
  assert.equal(done.status, 200);
  const ids = h.db().creds.filter(c => c.userId === 'o1').map(c => c.id);
  assert.equal(ids.length, MAX_PASSKEYS);
  assert.ok(ids.includes(fresh.id));
  assert.ok(!ids.includes(keys[0].id), 'Key 0 was the oldest');
  assert.ok(h.audit().some(e => e.ev === 'auth.recovery.ok' && /replaced Key 0/.test(e.msg || '')));
});

test('recover.js asks the running server for the owner’s code, by name or by id', async t => {
  const fresh = softPasskey();
  const h = await startServer(t, { users: [OWNER, ADMIN, ANA, user('u9', 'Ana')] });
  const { code, out } = await makeCode(h, 'Olga');
  assert.match(out, /owner/);
  assert.deepEqual(h.db().deviceLinks.map(l => [l.userId, l.kind, l.by]), [['o1', 'recovery', 'server']]);
  assert.ok(h.audit().some(e => e.ev === 'server.recovery.create' && e.tgt === 'o1'));
  assert.equal((await redeem(h, code, fresh)).done.body.user.id, 'o1');

  const two = await h.cli('ana');
  assert.equal(two.code, 1);
  assert.match(two.err, /--id u1/);
  assert.match(two.err, /--id u9/);
  const byId = await h.cli('--id', 'u9');
  assert.equal(byId.code, 0, byId.err);
  assert.equal(h.db().deviceLinks.find(l => l.userId === 'u9')?.kind, 'recovery');

  assert.equal((await h.cli('Nobody')).code, 1);
  assert.equal((await h.cli()).code, 2);
});

test('the admin socket is private, and recover.js says so when no server runs', async t => {
  const h = await startServer(t, { users: [OWNER] });
  const { socketDir, socketPath } = await import('../admin-socket.js');
  const dir = socketDir(h.env);
  const st = fs.statSync(dir);
  assert.equal(st.mode & 0o777, 0o700);
  assert.equal(fs.statSync(socketPath(h.env)).mode & 0o777, 0o600);
  h.child.kill('SIGKILL');
  await new Promise(r => h.child.once('exit', r));
  const r = await h.cli('Olga');
  assert.equal(r.code, 1);
  assert.match(r.err, /not running|Could not ask/);
});
