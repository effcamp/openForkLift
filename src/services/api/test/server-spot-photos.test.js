/* The pictures and notes of where the tape was (core/measure-place.ts, #552) on a real server.ts. Under test: only the
   owner gets one back, no API token of any scope reads the picture, its hash or the note, or takes them away with a write,
   and the sweep keeps a file for as long as a spot names it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOKEN_CATEGORIES } from '@forklift/contract/tokens';
import { boundPort, tokenFor, withSessions, putProfile, readProfile, readRecords, recordsReady, rpcMutate, rpcQuery } from './helpers.mjs';
import * as M from './media-samples.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => tokenFor(`${uid}:${Date.now() + 86400000}:0`);
const ANA = 'u_sp_ana', BO = 'u_sp_bo', ADMIN = 'u_sp_adm';
const cookie = uid => ({ Cookie: `gymsid=${mint(uid)}`, Origin: ORIGIN });
const bearer = token => ({ Authorization: `Bearer ${token}` });
const NOTE = '15 cm above the kneecap';
const ref = pic => ({ kind: 'image', hash: M.sha(pic), mime: 'image/webp', size: pic.length, width: 1200, height: 1600, at: 1 });
const stateWith = measureSpots => ({
  unit: 'kg', routines: [], workouts: [], bodyweight: [],
  measurements: [{ id: 'm1', d: '2026-12-24', t: 1, thighLeft: 55, other: [] }], measureSpots
});

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-spots-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [
      { id: ANA, name: 'Ana', created: new Date().toISOString(), admin: true, owner: true },
      { id: BO, name: 'Bo', created: new Date().toISOString() },
      { id: ADMIN, name: 'Admin', created: new Date().toISOString(), admin: true }
    ],
    creds: [], subs: []
  })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, MEDIA_MIN_FREE_MB: '1', ...env }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.api, cookie(ANA));
  h.put = async pic => {
    const r = await fetch(`${h.api}/api/media/${M.sha(pic)}`, { method: 'PUT', headers: { ...cookie(ANA), 'Content-Type': 'image/webp' }, body: pic });
    assert.equal(r.status, 201);
  };
  h.get = (hash, headers) => fetch(`${h.api}/api/media/${hash}`, { headers });
  h.push = state => putProfile(h.api, cookie(ANA), state);
  h.sweep = () => fetch(`${h.api}/api/media/sweep`, { method: 'POST', headers: { ...cookie(ANA), 'Content-Type': 'application/json' }, body: '{}' });
  // before the foods' pictures are read, no file is marked to go
  h.foodReady = async () => { for (let i = 0; i < 100 && !h.log.includes('nutrition is ready'); i++) await new Promise(r => setTimeout(r, 100)); };
  return h;
}

test('the owner gets the picture back; another account, an admin and a signed-out request get neither it nor its hash', async t => {
  const h = await start(t);
  const pic = M.webp(12000), hash = M.sha(pic);
  await h.put(pic);
  await h.push(stateWith({ thighLeft: { m: ref(pic), note: NOTE, _ts: 5 } }));

  const own = await h.get(hash, cookie(ANA));
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('cache-control'), 'private, no-store');
  assert.ok(Buffer.from(await own.arrayBuffer()).equals(pic));
  assert.equal((await readProfile(h.api, cookie(ANA))).S.measureSpots.thighLeft.m.hash, hash);

  // Whoever guesses the hash hears what is said of one that nobody has.
  for (const who of [BO, ADMIN]) {
    const [r, none] = [await h.get(hash, cookie(who)), await h.get('f'.repeat(64), cookie(who))];
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), await none.json());
    const records = JSON.stringify(await readRecords(h.api, cookie(who)).catch(e => String(e)));
    assert.ok(!records.includes(hash) && !records.includes(NOTE), who);
  }
  assert.equal((await h.get(hash, { Origin: ORIGIN })).status, 401);
  const out = JSON.stringify(await readRecords(h.api, { Origin: ORIGIN }).catch(e => String(e)));
  assert.ok(!out.includes(hash) && !out.includes(NOTE));
});

test('no API token gets the picture, its hash or the note, whatever it may read', async t => {
  const h = await start(t);
  const pic = M.webp(12000), hash = M.sha(pic);
  await h.put(pic);
  await h.push(stateWith({ thighLeft: { m: ref(pic), note: NOTE, _ts: 5 } }));
  const kept = (await readProfile(h.api, cookie(ANA))).S.measureSpots;

  const make = async scopes => {
    const r = await rpcMutate(h.api, 'tokens.create', { name: 'T', scopes }, cookie(ANA));
    assert.equal(r.status, 200, JSON.stringify([scopes, r.body]));
    return r.body.token;
  };
  const most = Object.fromEntries(TOKEN_CATEGORIES.map(c => [c.id, c.max]));
  assert.ok(most.measurements && most.health);
  for (const scopes of [...TOKEN_CATEGORIES.map(c => ({ [c.id]: c.max })), most]) {
    const name = Object.keys(scopes).join();
    const token = await make(scopes);
    assert.equal((await h.get(hash, bearer(token))).status, 401, name);
    const missing = await fetch(`${h.api}/api/media/missing`, { method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hash] }) });
    assert.equal(missing.status, 401, name);
    const read = JSON.stringify((await rpcQuery(h.api, 'tokenData.get', undefined, bearer(token))).body);
    assert.ok(!read.includes(hash) && !read.includes(NOTE) && !read.includes('measureSpots'), name);
    const records = JSON.stringify(await readRecords(h.api, bearer(token)).catch(e => String(e)));
    assert.ok(!records.includes(hash) && !records.includes(NOTE), name);
    const { tokens } = (await rpcQuery(h.api, 'tokens.list', undefined, cookie(ANA))).body;
    assert.equal((await rpcMutate(h.api, 'tokens.revoke', { id: tokens[0].id }, cookie(ANA))).status, 200);
  }

  // One that may write measurements can't put a place there, and leaves the one there is.
  const token = await make({ measurements: 'apply' });
  const now = (await rpcQuery(h.api, 'tokenData.get', undefined, bearer(token))).body;
  const bad = await rpcMutate(h.api, 'tokenData.put', { state: { ...now.state, measureSpots: {} }, baseRev: now.rev }, bearer(token));
  assert.equal(bad.status, 403);
  const measurements = [{ ...now.state.measurements[0], thighLeft: 56 }];
  const ok = await rpcMutate(h.api, 'tokenData.put', { state: { ...now.state, measurements }, baseRev: now.rev }, bearer(token));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(!JSON.stringify(ok.body).includes(hash));
  const { S } = await readProfile(h.api, cookie(ANA));
  assert.equal(S.measurements[0].thighLeft, 56);
  assert.deepEqual(S.measureSpots, kept);
});

test('the sweep keeps a picture while a spot names it, and frees one that was replaced or removed', async t => {
  const h = await start(t, { MEDIA_GC_GRACE_DAYS: '0' });
  await h.foodReady();
  assert.equal((await rpcQuery(h.api, 'system.config')).body.media.spots, true);
  const [first, second, neck] = [M.webp(9000), M.webp(9001), M.webp(9002)];
  for (const pic of [first, second, neck]) await h.put(pic);
  const there = async () => Promise.all([first, second, neck].map(async p => (await h.get(M.sha(p), cookie(ANA))).status));

  await h.push(stateWith({ waist: { m: ref(first), _ts: 1 }, neck: { m: ref(neck), note: NOTE, _ts: 1 }, hips: { m: ref(second), _ts: 1 } }));
  assert.equal((await h.sweep()).status, 200);
  assert.deepEqual(await there(), [200, 200, 200]);

  // The waist's is replaced by another one, the neck's is taken away and its note stays.
  await h.push(stateWith({ waist: { m: ref(second), _ts: 2 }, neck: { note: NOTE, _ts: 2 } }));
  await h.sweep();
  assert.deepEqual(await there(), [404, 200, 404]);
});
