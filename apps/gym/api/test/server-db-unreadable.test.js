/* An unreadable db.json (a write cut short by a power loss, a damaged restore) booted with zero
   users and the first save replaced it: every profile locked out, every history orphaned, the
   first visitor admin under FIRST_USER_ADMIN. And an unreadable profile document from before
   records must not be imported as an empty profile, which every device would then adopt. (QA 2026-10-06.) Real server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, recordsReady } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const cookie = uid => { const p = `${uid}:${Date.now() + 86400000}:0`; return `gymsid=${tokenFor(p)}`; };
const USERS = [{ id: 'u_a', name: 'Anna', created: new Date().toISOString() }, { id: 'u_b', name: 'Bruno', created: new Date().toISOString() }];

function dataDir(t, users = USERS) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-dbx-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(d, 'db.json'), JSON.stringify(withSessions({ users, creds: [], subs: [] })));
  return d;
}
function start(t, d, env = {}) {
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: d, ORIGIN: 'http://localhost:8080', ...env } });
  const h = { log: '', child };
  child.stdout.on('data', x => h.log += x); child.stderr.on('data', x => h.log += x);
  h.exit = new Promise(r => child.on('exit', code => r(code)));
  t.after(() => child.kill('SIGKILL'));
  return h;
}

test('db.json cut short with no previous version: the server refuses to start and keeps the file', async t => {
  const d = dataDir(t);
  const full = fs.readFileSync(path.join(d, 'db.json'), 'utf8');
  fs.writeFileSync(path.join(d, 'db.json'), full.slice(0, full.length >> 1));
  const h = start(t, d);
  assert.equal(await h.exit, 1);
  assert.match(h.log, /Refusing to start/);
  assert.equal(fs.readFileSync(path.join(d, 'db.json'), 'utf8'), full.slice(0, full.length >> 1));
  assert.ok(fs.readdirSync(d).some(f => f.startsWith('db.json.unreadable-')));
});

test('db.json cut short with a readable db.json.bak: the move into the database takes the copy', async t => {
  const d = dataDir(t);
  fs.copyFileSync(path.join(d, 'db.json'), path.join(d, 'db.json.bak'));
  fs.writeFileSync(path.join(d, 'db.json'), '');
  const h = start(t, d);
  const base = `http://127.0.0.1:${await boundPort(h.child, () => h.log)}`;
  const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie('u_b') } })).json();
  assert.equal(me.user?.id, 'u_b');
  assert.match(h.log, /using db\.json\.bak/);
  assert.ok(fs.existsSync(path.join(d, 'db.json.imported.bak')), 'kept aside once moved');
});

// The database keeps the server's state from then on: a restart finds the profile and the session
// a sign-up made, and db.json, even put back damaged, is never read again.
test('after the move, a restart reads the database: the new profile and its session are still there', async t => {
  const d = dataDir(t, []);   // sign-up is open only on a server with no profile
  let h = start(t, d);
  const base = `http://127.0.0.1:${await boundPort(h.child, () => h.log)}`;
  const r = await fetch(`${base}/api/register/password`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' },
    body: JSON.stringify({ name: 'Carla', password: 'correct horse battery 1' }) });
  assert.equal(r.status, 200, await r.clone().text());
  const carla = (await r.json()).user?.id;
  const own = /gymsid=([^;]+)/.exec(r.headers.get('set-cookie'))[1];
  h.child.kill('SIGKILL'); await h.exit;
  assert.ok(fs.existsSync(path.join(d, 'db.json.imported')));
  fs.writeFileSync(path.join(d, 'db.json'), '{"users":[{"id"');
  h = start(t, d);
  const base2 = `http://127.0.0.1:${await boundPort(h.child, () => h.log)}`;
  const me = await (await fetch(`${base2}/api/me`, { headers: { Cookie: `gymsid=${own}` } })).json();
  assert.equal(me.user?.id, carla);
});

test('an unreadable owner\'s document is not imported and is not moved: the next start tries again', async t => {
  const d = dataDir(t, [{ ...USERS[0], admin: true, owner: true }, USERS[1]]);
  fs.writeFileSync(path.join(d, 'state-u_a.json'), '{"_rev":7,"workouts":[{"id":"w1"');
  const h = start(t, d);
  const base = `http://127.0.0.1:${await boundPort(h.child, () => h.log)}`;
  const headers = { Cookie: cookie('u_a') };
  await recordsReady(base, headers);
  const r = await (await fetch(`${base}/api/gym/sync`, { headers })).json();
  assert.deepEqual(r.records, [], 'nothing of it was taken for the profile');
  assert.match(h.log, /was not imported/);
  assert.equal(fs.readFileSync(path.join(d, 'state-u_a.json'), 'utf8'), '{"_rev":7,"workouts":[{"id":"w1"');
  assert.equal(fs.existsSync(path.join(d, 'state-u_a.json.imported')), false);
});
