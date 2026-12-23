/* The gym's records in Postgres (records.ts, docs/design/SYNC.md): a device reads and writes them over tRPC
   (sync.exchange), the only sync there is. Real server.ts in a child, a throwaway Postgres (Testcontainers). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasProfile, migrate, openDb, writeDiff } from '@forklift/db';
import { startPostgres } from '@forklift/test-postgres';
import { hashPassword } from '../password.ts';
import { boundPort, flat, rpcPath } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const GOOD = 'correct horse battery 1';
let pg, pwHash;
before(async () => { [pg, pwHash] = await Promise.all([startPostgres(), hashPassword(GOOD)]); });
after(async () => { await pg?.stop(); });

const DOC = {
  unit: 'kg',
  workouts: [{ id: 'w1', d: '2026-12-01', entries: [{ id: 'squat', sets: [{ w: 100, r: 5 }] }] }],
  routines: [{ id: 'r1', name: 'Push' }],
  exWeights: { squat: 100 },
};

/** `state`: the profile its database has already. */
async function startServer(t, { env = {}, state = DOC, file } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-sync-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const owner = { id: 'o1', name: 'Olga', created: new Date().toISOString(), admin: true, owner: true, pw: { h: pwHash, set: new Date().toISOString() } };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [owner], subs: [] }));
  if (file) fs.writeFileSync(path.join(dataDir, 'state-o1.json'), file);
  if (state) await seed(env.DATABASE_URL, state);
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, TRUST_PROXY: '1', ADMIN_SOCKET_DIR: path.join(dataDir, 'sock'), ...env },
  });
  const h = { log: '', dataDir, stop: () => new Promise(done => { child.once('exit', done); child.kill('SIGTERM'); }) };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.req = async (method, p, { body, cookie } = {}) => {
    const r = await fetch(api + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '198.51.100.7', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: flat(await r.json()), cookie: set ? set.split(';')[0] : null };
  };
  h.cookie = (await h.req('POST', '/api/login/password', { body: { password: GOOD } })).cookie;
  assert.ok(h.cookie, 'signed in');
  h.call = (input, who = { cookie: h.cookie }) => h.req('POST', rpcPath('sync.exchange'), { ...who, body: { unit: 'kg', since: 0, edits: [], ...input } });
  // Records come on once the database is migrated and the profile read.
  h.ready = async () => {
    for (let i = 0; i < 100; i++) {
      const r = await h.call();
      if (r.status !== 503) return r;
      await new Promise(res => setTimeout(res, 100));
    }
    throw new Error('records never came on:\n' + h.log);
  };
  return h;
}

async function freshDb() {
  // One database per test.
  const name = 'gym_' + crypto.randomBytes(4).toString('hex');
  // postgres.js is src/packages/db's dependency, not the api's.
  const { default: postgres } = await import('postgres');
  const sql = postgres(pg.url, { max: 1 });
  await sql.unsafe(`create database ${name}`);
  await sql.end();
  const u = new URL(pg.url); u.pathname = '/' + name;
  return u.href;
}

/** The profile in a database, unless it has one. */
async function seed(url, state) {
  const db = openDb(url, { max: 1 });
  await migrate(db);
  if (!(await hasProfile(db))) await writeDiff(db, {}, state);
  await db.$client.end();
}

test('a profile file from before records is not taken in, stays where it is, and the log says so while there is no profile', async t => {
  const url = await freshDb();
  const file = JSON.stringify({ ...DOC, _rev: 4 });
  const h = await startServer(t, { env: { DATABASE_URL: url }, state: null, file });
  assert.deepEqual((await h.ready()).body.records, []);
  assert.match(h.log, /state-o1\.json has a profile from before/);
  assert.equal(fs.readFileSync(path.join(h.dataDir, 'state-o1.json'), 'utf8'), file);
  // With a profile in the records there is nothing to say.
  const other = await startServer(t, { env: { DATABASE_URL: url }, file });
  assert.equal((await other.ready()).body.records.length, 4);
  assert.doesNotMatch(other.log, /from before ForkLift/);
});

test('a device\'s records reach the server\'s own readers; the document routes are gone', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  for (const [m, p] of [['GET', '/api/data'], ['GET', '/api/data/rev'], ['PUT', '/api/data']]) {
    assert.equal((await h.req(m, p, { cookie: h.cookie, ...(m === 'PUT' ? { body: { state: { unit: 'kg' } } } : {}) })).status, 404, `${m} ${p}`);
  }
  const check = async () => (await h.req('GET', '/api/nudge-check?date=2026-11-30', { cookie: h.cookie })).body;
  assert.equal((await check()).done, false);
  const at = Date.now();
  const posted = await h.call({ edits: [{ kind: 'workout', id: 'w0', at, ord: -1, movedAt: at, data: { id: 'w0', d: '2026-11-30', entries: [] } }] });
  assert.equal(posted.body.written, 1);
  let got;
  for (let i = 0; i < 50; i++) {
    got = await check();
    if (got.done) break;
    await new Promise(res => setTimeout(res, 100));
  }
  assert.equal(got.done, true);
  assert.equal(got.rev, posted.body.cursor);
});

test('the same edits sent twice at once are written once, and neither device hears that it lost', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  const since = (await h.ready()).body.cursor;
  for (let i = 0; i < 15; i++) {
    const at = Date.now();
    const edits = [1, 2, 3].map(n => ({ kind: 'workout', id: `t${i}-${n}`, at, data: { id: `t${i}-${n}`, d: '2026-12-02', entries: [] } }));
    const both = await Promise.all([h.call({ since, edits }), h.call({ since, edits })]);
    assert.deepEqual(both.map(r => [r.status, r.body.refused.length]), [[200, 0], [200, 0]], `round ${i}: ${JSON.stringify(both.map(r => r.body))}`);
    assert.deepEqual(both.map(r => r.body.written).sort(), [0, 3]);
  }
});

test('a device hears that the server was put back to an earlier backup, and what it sends goes in by its time', async t => {
  const url = await freshDb();
  const name = new URL(url).pathname.slice(1);
  const admin = async sql => {
    const { default: postgres } = await import('postgres');
    const c = postgres(pg.url, { max: 1 });
    await c.unsafe(sql);
    await c.end();
  };
  const run = async () => { const h = await startServer(t, { env: { DATABASE_URL: url } }); await h.ready(); return h; };
  const call = (h, input) => h.call(input).then(r => r.body);
  const edit = id => ({ kind: 'workout', id, at: Date.now(), data: { id, d: '2026-12-02', entries: [] } });

  let h = await run();
  const first = await call(h, {});
  assert.ok(first.start);
  assert.equal(first.putBackTo, null);
  await h.stop();
  await admin(`create database ${name}_backup template ${name}`);

  h = await run(); // an ordinary restart
  const heard = { start: first.start, read: first.read };
  const sent = await call(h, { ...heard, since: first.cursor, edits: [edit('w2')] });
  assert.deepEqual([sent.written, sent.putBackTo], [1, null]);
  assert.notEqual(sent.start, first.start);
  const now = { start: sent.start, read: sent.read };
  assert.equal((await call(h, { since: first.cursor, ...now })).putBackTo, null);
  await h.stop();

  await admin(`drop database ${name}`);
  await admin(`create database ${name} template ${name}_backup`);
  h = await run();
  const back = await call(h, { ...now, since: sent.cursor, edits: [edit('w3')] });
  assert.deepEqual([back.written, back.putBackTo], [1, first.cursor]);
  // It hears all there is, from the first record on.
  assert.deepEqual(back.records.filter(x => x.kind === 'workout').map(x => x.id), ['w1']);
  // Then it goes on as usual.
  const again = await call(h, { start: back.start, read: back.read, since: back.cursor, edits: [edit('w2')] });
  assert.deepEqual([again.written, again.putBackTo], [1, null]);
});

test('the server switches kg and lb: once, for every device, and an assistant writes on it again in the new unit', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() }, state: { ...DOC, exWeights: { squat: { w: 100 } } } });
  const first = (await h.ready()).body;
  const flip = (input, who = { cookie: h.cookie }) => h.req('POST', rpcPath('sync.switchUnit'), { ...who, body: input });
  assert.equal((await flip({ unit: 'lb', convert: true }, {})).status, 401);
  for (const bad of [{}, { unit: 'stone', convert: true }, { unit: 'lb' }]) assert.equal((await flip(bad)).status, 400, JSON.stringify(bad));

  // An assistant has read the profile in kg.
  const made = await h.req('POST', '/api/trpc/tokens.create', { cookie: h.cookie, body: { name: 'AI', scopes: { workouts: 'apply' } } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const token = (m, op, body) => fetch(h.api + '/api/trpc/tokenData.' + op, {
    method: m, headers: { Authorization: 'Bearer ' + made.body.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body)
  }).then(async r => ({ status: r.status, body: flat(await r.json()) }));
  const read = (await token('GET', 'get')).body;
  assert.equal(read.state.unit, 'kg');

  const heard = { start: first.start, read: first.cursor };
  const one = await flip({ unit: 'lb', convert: true, ...heard });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  const { now, ...answer } = one.body;
  assert.equal(typeof now, 'number');
  assert.ok(answer.seq > first.cursor);
  assert.ok(answer.at <= now && answer.at > now - 60_000);
  assert.deepEqual(answer, { unit: 'lb', convert: true, seq: answer.seq, at: answer.at, start: first.start, putBackTo: null });
  // The answer was lost and it asks again, or another device asks for the same with the other choice.
  for (const convert of [true, false]) assert.deepEqual({ ...(await flip({ unit: 'lb', convert, ...heard })).body, now }, one.body);

  const pulled = (await h.call({ unit: 'lb', since: first.cursor, ...heard })).body;
  assert.deepEqual(pulled.records.map(r => r.id), ['unit', 'unitSet', ...pulled.records.slice(2).map(r => r.id)]);
  assert.equal(pulled.unit.seq, answer.seq);
  assert.equal(pulled.records.find(r => r.kind === 'workout').data.entries[0].sets[0].w, 220.5);

  // Its write over what it read is refused, with the profile as it is now.
  const add = S => ({ ...S, workouts: [...S.workouts, { id: 'ai', d: '2026-12-02', entries: [{ id: 'squat', sets: [{ w: 100, r: 5 }] }] }] });
  const stale = await token('POST', 'put', { state: add(read.state), baseRev: read.rev });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.state.unit, 'lb');
  assert.deepEqual(stale.body.state.workouts.map(w => [w.id, w.entries[0].sets[0].w]), [['w1', 220.5]]);
  assert.equal((await token('POST', 'put', { state: add(stale.body.state), baseRev: stale.body.rev })).status, 200);

  // A device that heard of more than this server has (it was put back to a backup) changes nothing before it has read it.
  const lost = await flip({ unit: 'kg', convert: true, start: 'another', read: 999999 });
  assert.equal(lost.status, 200);
  assert.notEqual(lost.body.putBackTo, null);
  assert.equal(lost.body.unit, 'lb');
  assert.equal((await token('GET', 'get')).body.state.unit, 'lb');
  // One that was made before the last switch is not made again.
  assert.equal((await flip({ unit: 'kg', convert: true, at: answer.at - 1 })).body.unit, 'lb');
  assert.equal((await flip({ unit: 'kg', convert: true, at: 'now' })).status, 400);
});

test('a device sends its edits and hears all the rest in one call; sent again it changes nothing', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  const { call } = h;
  assert.equal((await call({}, {})).status, 401);
  for (const bad of [{ unit: 'stone' }, { since: -1 }, { limit: 0 }, { edits: 'no' }, { edits: Array.from({ length: 501 }, () => ({})) }]) assert.equal((await call(bad)).status, 400, JSON.stringify(bad).slice(0, 80));

  const all = (await call({})).body;
  assert.deepEqual([all.more, all.written, all.putBackTo, all.unit.unit, typeof all.now], [false, 0, null, 'kg', 'number']);
  assert.deepEqual(all.records.filter(r => r.kind === 'workout').map(r => [r.id, r.data.entries[0].sets[0].w]), [['w1', 100]]);
  const heard = { start: all.start, read: all.read };

  // A new one, an older edit of what is there, and three that are not weighed at all; the others go in without them.
  const at = Date.now();
  const w0 = { kind: 'workout', id: 'w0', at, data: { id: 'w0', d: '2026-11-30', entries: [] }, ord: -1, movedAt: at };
  const edits = [w0, { kind: 'routine', id: 'r1', at: -1, data: { id: 'r1' } }, { id: 'x' }, null, { ...w0, id: 'far', data: { ...w0.data, id: 'far' }, at: at + 3_600_000 }];
  const sent = (await call({ since: all.cursor, ...heard, edits })).body;
  assert.equal(sent.written, 1, JSON.stringify(sent));
  assert.deepEqual(sent.refused.map(r => r.id), ['r1', 'x', '', 'far']);
  assert.deepEqual(sent.records, []);
  const again = (await call({ since: all.cursor, ...heard, edits: [w0] })).body;
  assert.deepEqual([again.written, again.refused, again.cursor], [0, [], sent.cursor]);

  // The server's own readers see it, and another device's later edit wins over it.
  assert.equal((await h.req('GET', '/api/nudge-check?date=2026-11-30', { cookie: h.cookie })).body.done, true);
  assert.equal((await call({ edits: [{ ...w0, at: at + 1, data: { ...w0.data, note: 'elsewhere' } }] })).body.written, 1);
  const lost = (await call({ since: sent.cursor, ...heard, edits: [w0] })).body;
  assert.deepEqual([lost.written, lost.records.map(r => [r.id, r.at, r.data.note])], [0, [['w0', at + 1, 'elsewhere']]]);

  // A server that knows nothing of what the device heard answers from the first record on.
  const back = (await call({ since: 999999, start: 'another', read: 999999 })).body;
  assert.notEqual(back.putBackTo, null);
  assert.ok(back.records.some(r => r.id === 'w1'));
});
