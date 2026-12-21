/* health.cursors and health.upload over tRPC (docs/HEALTH_DATA.md): the phone's Health Connect records,
   for the owner's session only, within the server's limits, and out of the log and of the profile.
   Real server.ts in a child. */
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
import { boundPort, flat, tokenFor, withSessions, recordsReady, rpcQuery, rpcMutate } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANA = 'u_ana', BEA = 'u_bea';
const as = uid => ({ Authorization: `Bearer ${tokenFor(`${uid}:${Date.now() + 86400000}:0`)}` });
const T = Date.UTC(2026, 4, 3, 8);
const rec = (id, over = {}) => ({ id, type: 'HeartRate', origin: 'com.example.watch', start: T, end: T + 60000, zoneOffset: 7200, modified: T, data: { samples: [[T, 61]] }, ...over });
const batch = (from, to, over = {}) => ({ source: 'phone-one', stream: 'HeartRate', from, to, records: [], deleted: [], ...over });
// The app says its contract with every call; a mutation that says none is from before there were any.
const upload = `health.upload?contract=${CONTRACT}`;

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-healthup-'));
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: ANA, name: 'Ana', created: now, admin: true, owner: true }, { id: BEA, name: 'Bea', created: now }], creds: [], subs: [],
  })));
  fs.writeFileSync(path.join(dataDir, `state-${ANA}.json`), JSON.stringify({ unit: 'kg', workouts: [], routines: [] }));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080' },
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.base = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.base, as(ANA));
  return h;
}

test('the owner’s phone sends records and hears where it got to; a repeat changes nothing', async t => {
  const { base } = await startServer(t);
  const cursors = () => rpcQuery(base, 'health.cursors', { source: 'phone-one' }, as(ANA));
  assert.deepEqual((await cursors()).body, {});
  const first = batch(null, 'c1', { records: [rec('a')] });
  assert.deepEqual((await rpcMutate(base, upload, first, as(ANA))).body, { applied: true, cursor: 'c1' });
  assert.deepEqual((await rpcMutate(base, upload, first, as(ANA))).body, { applied: false, cursor: 'c1' });
  assert.deepEqual((await cursors()).body, { HeartRate: 'c1' });

  // As the phone sends it: gzipped.
  const r = await fetch(`${base}/api/trpc/${upload}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...as(ANA) },
    body: zlib.gzipSync(JSON.stringify(batch('c1', 'c2', { deleted: ['a'] }))),
  });
  assert.deepEqual(flat(await r.json()), { applied: true, cursor: 'c2' });

  // Nothing of it in what the devices sync or a backup is made from.
  const pull = await rpcQuery(base, 'sync.pull', { since: 0, limit: 5000 }, as(ANA));
  assert.doesNotMatch(JSON.stringify(pull.body), /com\.example\.watch|HeartRate/);
});

test('nobody else sends or asks: signed out, another profile, an API token', async t => {
  const { base } = await startServer(t);
  await rpcMutate(base, upload, batch(null, 'c1', { records: [rec('a')] }), as(ANA));
  const made = await rpcMutate(base, 'tokens.create', { name: 'x', scopes: { bodyweight: 'apply', reports: 'apply', workouts: 'apply' } }, { ...as(ANA), 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(made.status, 200);
  const token = { Authorization: `Bearer ${made.body.token}` };
  assert.match(token.Authorization, /ogt_/);
  for (const [who, headers, status] of [['nobody', {}, 401], ['Bea', as(BEA), 403], ['a token', token, 401]]) {
    assert.equal((await rpcQuery(base, 'health.cursors', { source: 'phone-one' }, headers)).status, status, who);
    assert.equal((await rpcMutate(base, upload, batch('c1', 'c2', { deleted: ['a'] }), headers)).status, status, who);
  }
  assert.deepEqual((await rpcQuery(base, 'health.cursors', { source: 'phone-one' }, as(ANA))).body, { HeartRate: 'c1' });
});

test('a batch over the limits is refused whole', async t => {
  const { base } = await startServer(t);
  const send = async over => (await rpcMutate(base, upload, batch(null, 'c1', over), as(ANA))).status;
  assert.equal(await send({ records: Array.from({ length: 501 }, (_, i) => rec('r' + i)) }), 400);
  assert.equal(await send({ deleted: Array.from({ length: 5001 }, (_, i) => 'r' + i) }), 400);
  assert.equal(await send({ records: [rec('big', { data: { notes: 'x'.repeat(5 * 1024 * 1024) } })] }), 413);
  for (const bad of [{ start: 9e15 }, { start: 1.5 }, { id: '' }, { type: 'a b' }, { data: [] }, { zoneOffset: 1e6 }])
    assert.equal(await send({ records: [rec('a', bad)] }), 400, JSON.stringify(bad));
  assert.deepEqual((await rpcQuery(base, 'health.cursors', { source: 'phone-one' }, as(ANA))).body, {});
  assert.equal(await send({ records: Array.from({ length: 500 }, (_, i) => rec('r' + i)) }), 200);
});

test('an app of another contract waits, and the log holds nothing of a record', async t => {
  const h = await startServer(t);
  const other = await rpcMutate(h.base, `health.upload?contract=${CONTRACT + 1}`, batch(null, 'c1', { records: [rec('a')] }), as(ANA));
  assert.deepEqual([other.status, other.body.code], [503, 'contract']);
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(h.dataDir) });
  await c.connect();
  // A constraint's error quotes the whole row it refused.
  await c.query("alter table health.records add constraint no_secrets check (data->>'title' is null)");
  await c.end();
  const r = await rpcMutate(h.base, upload, batch(null, 'c1', { records: [rec('a', { data: { title: 'Secret run' } })] }), as(ANA));
  assert.deepEqual([r.status, r.body.error], [500, 'server error']);
  assert.match(h.log, /health records: the database refused \(23514\)/);
  assert.doesNotMatch(h.log, /Secret run|com\.example\.watch/);
});

test('every record type the phone knows is taken', async t => {
  const { base } = await startServer(t);
  const java = fs.readFileSync(path.join(API, '../../apps/android/app/src/main/java/io/github/effcamp/forklift/HealthExport.java'), 'utf8');
  const types = [...java.matchAll(/\btype\((\w+)Record\.class\)|new Type\((\w+)Record\.class/g)].map(m => m[1] ?? m[2]);
  assert.equal(types.length, 41);
  assert.ok(types.includes('Vo2Max'));
  for (const type of [...types, 'StepsDaily']) {
    const r = await rpcMutate(base, upload, batch(null, 'c1', { stream: type, records: [rec(`id-${type}`, { type })] }), as(ANA));
    assert.deepEqual(r.body, { applied: true, cursor: 'c1' }, type);
  }
});
