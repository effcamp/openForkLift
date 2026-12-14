/* The gym's records in Postgres (records.js, docs/WAVE3.md): the owner's JSON document goes in
   once at start, every save of it is written through, and a device reads and writes records one at
   a time over /api/gym/sync. Real server.js in a child, a throwaway Postgres (Testcontainers). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPostgres } from '@forklift/test-postgres';
import { hashPassword } from '../password.js';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const GOOD = 'correct horse battery 1';
let pg, pwHash;
before(async () => { [pg, pwHash] = await Promise.all([startPostgres(), hashPassword(GOOD)]); });
after(async () => { await pg?.stop(); });

const DOC = {
  _rev: 4, _wid: 'abc', unit: 'kg',
  workouts: [{ id: 'w1', d: '2026-12-01', entries: [{ id: 'squat', sets: [{ w: 100, r: 5 }] }] }],
  routines: [{ id: 'r1', name: 'Push' }],
  exWeights: { squat: 100 },
};

async function startServer(t, { env = {}, state = DOC } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-sync-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const owner = { id: 'o1', name: 'Olga', created: new Date().toISOString(), admin: true, owner: true, pw: { h: pwHash, set: new Date().toISOString() } };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [owner], subs: [] }));
  if (state) fs.writeFileSync(path.join(dataDir, 'state-o1.json'), JSON.stringify(state));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, TRUST_PROXY: '1', ADMIN_SOCKET_DIR: path.join(dataDir, 'sock'), ...env },
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.req = async (method, p, { body, cookie } = {}) => {
    const r = await fetch(api + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '198.51.100.7', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: await r.json(), cookie: set ? set.split(';')[0] : null };
  };
  h.cookie = (await h.req('POST', '/api/login/password', { body: { password: GOOD } })).cookie;
  assert.ok(h.cookie, 'signed in');
  // Records come on once the database is migrated and the document imported.
  h.ready = async () => {
    for (let i = 0; i < 100; i++) {
      const r = await h.req('GET', '/api/gym/sync', { cookie: h.cookie });
      if (r.status !== 503) return r;
      await new Promise(res => setTimeout(res, 100));
    }
    throw new Error('records never came on:\n' + h.log);
  };
  return h;
}

async function freshDb() {
  // One database per test, so each import starts from an empty profile.
  const name = 'gym_' + crypto.randomBytes(4).toString('hex');
  // postgres.js is packages/db's dependency, not the api's.
  const { default: postgres } = await import('../../../../packages/db/node_modules/postgres/src/index.js');
  const sql = postgres(pg.url, { max: 1 });
  await sql.unsafe(`create database ${name}`);
  await sql.end();
  const u = new URL(pg.url); u.pathname = '/' + name;
  return u.href;
}

test('without DATABASE_URL the sync routes say records are off, and the rest works as before', async t => {
  const h = await startServer(t);
  const r = await h.req('GET', '/api/gym/sync', { cookie: h.cookie });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'records-off');
  assert.equal((await h.req('GET', '/api/data', { cookie: h.cookie })).body.rev, 4);
});

test('the owner\'s document goes in once at start, without the server\'s own bookkeeping', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  const r = await h.ready();
  assert.equal(r.status, 200);
  const ids = r.body.records.map(x => `${x.kind}:${x.id}`).sort();
  assert.deepEqual(ids, ['map_entry:exWeights:squat', 'routine:r1', 'setting:unit', 'workout:w1']);
  assert.equal(r.body.more, false);
  assert.ok(r.body.cursor > 0);
  assert.equal((await h.req('GET', '/api/gym/sync', { cookie: h.cookie })).status, 200);
  assert.equal((await h.req('GET', '/api/gym/sync?since=-1', { cookie: h.cookie })).body.code, 'since-invalid');
  assert.equal((await h.req('GET', '/api/gym/sync')).status, 401);
});

test('a save of the document is written through as records', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  const { body: { cursor } } = await h.ready();
  const { _rev, _wid, ...profile } = DOC;
  const next = { ...profile, unit: 'lb', routines: [] };
  const put = await h.req('PUT', '/api/data', { cookie: h.cookie, body: { state: next, baseRev: 4 } });
  assert.equal(put.status, 200);
  let changed;
  for (let i = 0; i < 50; i++) {
    changed = (await h.req('GET', `/api/gym/sync?since=${cursor}`, { cookie: h.cookie })).body.records;
    if (changed.length >= 2) break;
    await new Promise(res => setTimeout(res, 100));
  }
  assert.deepEqual(changed.map(x => [x.kind, x.id, x.deleted, x.data]).sort(),
    [['routine', 'r1', true, { id: 'r1', name: 'Push' }], ['setting', 'unit', false, 'lb']]);
});

test('a device\'s records reach the document, one revision further; config says records are on', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  assert.equal((await h.req('GET', '/api/config', { cookie: h.cookie })).body.records, true);
  assert.equal((await h.req('GET', '/api/config')).body.records, undefined);
  const changes = [
    { opId: 'm1', kind: 'workout', id: 'w0', baseVersion: 0, at: Date.now(), ord: -1, data: { id: 'w0', d: '2026-11-30', entries: [] } },
    { opId: 'm2', kind: 'setting', id: 'unit', baseVersion: 1, at: Date.now(), data: 'lb' },
  ];
  assert.deepEqual((await h.req('POST', '/api/gym/sync', { cookie: h.cookie, body: { changes } })).body.results.map(r => r.status), ['ok', 'ok']);
  let doc;
  for (let i = 0; i < 50; i++) {
    doc = (await h.req('GET', '/api/data', { cookie: h.cookie })).body;
    if (doc.rev > 4) break;
    await new Promise(res => setTimeout(res, 100));
  }
  assert.equal(doc.rev, 5);
  assert.equal(doc.state.unit, 'lb');
  assert.deepEqual(doc.state.workouts.map(w => w.id), ['w0', 'w1']);
  assert.deepEqual(doc.state.exWeights, { squat: 100 });
  // A save of that document by an app that still syncs it writes only what it changed.
  const { body: { cursor } } = await h.req('GET', '/api/gym/sync?since=0&limit=5000', { cookie: h.cookie });
  const next = { ...doc.state, routines: [...doc.state.routines, { id: 'r2', name: 'Pull' }] };
  assert.equal((await h.req('PUT', '/api/data', { cookie: h.cookie, body: { state: next, baseRev: 5 } })).status, 200);
  let changed = [];
  for (let i = 0; i < 50 && !changed.length; i++) {
    changed = (await h.req('GET', `/api/gym/sync?since=${cursor}`, { cookie: h.cookie })).body.records;
    if (!changed.length) await new Promise(res => setTimeout(res, 100));
  }
  assert.deepEqual(changed.map(x => `${x.kind}:${x.id}`), ['routine:r2']);
});

test('a device writes records one change at a time; a retry is answered the same', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  const change = { opId: 'dev1-1', kind: 'workout', id: 'w2', baseVersion: 0, at: Date.now(), data: { id: 'w2', d: '2026-12-02', entries: [] } };
  const one = await h.req('POST', '/api/gym/sync', { cookie: h.cookie, body: { changes: [change, { opId: 'x' }] } });
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.results.map(r => r.status), ['ok', 'invalid']);
  assert.equal(one.body.results[0].version, 1);
  assert.equal(one.body.cursor, one.body.results[0].seq);
  const again = await h.req('POST', '/api/gym/sync', { cookie: h.cookie, body: { changes: [change] } });
  assert.deepEqual(again.body.results[0], one.body.results[0]);
  // A change made on the imported workout before any edit of it wins.
  const edit = await h.req('POST', '/api/gym/sync', { cookie: h.cookie, body: { changes: [{ opId: 'dev2-1', kind: 'workout', id: 'w1', baseVersion: 0, at: 1, data: { id: 'w1', d: '2026-12-01', entries: [] } }] } });
  assert.equal(edit.body.results[0].status, 'ok');
  assert.equal((await h.req('POST', '/api/gym/sync', { cookie: h.cookie, body: { changes: 'no' } })).body.code, 'changes-invalid');
  assert.equal((await h.req('POST', '/api/gym/sync', { body: { changes: [] } })).status, 401);
});
