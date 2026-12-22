/* The gym's records in Postgres (records.ts, docs/design/SYNC.md): the owner's JSON document from before
   records goes in once at start and is kept aside, and a device reads and writes records one at a
   time over tRPC (sync.pull, sync.push), the only sync there is. Real server.ts in a child, a throwaway Postgres (Testcontainers). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPostgres } from '@forklift/test-postgres';
import { hashPassword } from '../password.ts';
import { boundPort, flat, queryPath } from './helpers.mjs';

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
  // Records come on once the database is migrated and the document imported.
  h.ready = async () => {
    for (let i = 0; i < 100; i++) {
      const r = await h.req('GET', queryPath('sync.pull', { since: 0 }), { cookie: h.cookie });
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
  // postgres.js is src/packages/db's dependency, not the api's.
  const { default: postgres } = await import('postgres');
  const sql = postgres(pg.url, { max: 1 });
  await sql.unsafe(`create database ${name}`);
  await sql.end();
  const u = new URL(pg.url); u.pathname = '/' + name;
  return u.href;
}

test('the owner\'s document goes in once at start, without the server\'s own bookkeeping', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  const r = await h.ready();
  assert.equal(r.status, 200);
  const ids = r.body.records.map(x => `${x.kind}:${x.id}`).sort();
  assert.deepEqual(ids, ['map_entry:exWeights:squat', 'routine:r1', 'setting:unit', 'workout:w1']);
  assert.equal(r.body.more, false);
  assert.ok(r.body.cursor > 0);
  // the server's clock, which a device corrects its own by (#92)
  assert.ok(Math.abs(r.body.now - Date.now()) < 60000);
  assert.equal((await h.req('GET', queryPath('sync.pull', { since: 0 }), { cookie: h.cookie })).status, 200);
  assert.equal((await h.req('GET', queryPath('sync.pull', { since: -1 }), { cookie: h.cookie })).status, 400);
  assert.equal((await h.req('GET', queryPath('sync.pull', { since: 0 }))).status, 401);
});

test('the document is kept aside once imported; a second one finds the profile there and is only kept aside', async t => {
  const url = await freshDb();
  const h = await startServer(t, { env: { DATABASE_URL: url } });
  await h.ready();
  assert.equal(fs.existsSync(path.join(h.dataDir, 'state-o1.json')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.dataDir, 'state-o1.json.imported'), 'utf8')), DOC);
  // Another server on the same database, with a document of its own: the records stay as they are.
  const other = await startServer(t, { env: { DATABASE_URL: url }, state: { ...DOC, unit: 'lb', routines: [] } });
  const r = await other.ready();
  assert.deepEqual(r.body.records.map(x => `${x.kind}:${x.id}`).sort(), ['map_entry:exWeights:squat', 'routine:r1', 'setting:unit', 'workout:w1']);
  assert.equal(r.body.records.find(x => x.kind === 'setting').data, 'kg');
  for (let i = 0; i < 50 && fs.existsSync(path.join(other.dataDir, 'state-o1.json')); i++) await new Promise(res => setTimeout(res, 100));
  assert.ok(fs.existsSync(path.join(other.dataDir, 'state-o1.json.imported')));
});

test('a device\'s records reach the server\'s own readers; the document routes are gone', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  for (const [m, p] of [['GET', '/api/data'], ['GET', '/api/data/rev'], ['PUT', '/api/data']]) {
    assert.equal((await h.req(m, p, { cookie: h.cookie, ...(m === 'PUT' ? { body: { state: { unit: 'kg' } } } : {}) })).status, 404, `${m} ${p}`);
  }
  const check = async () => (await h.req('GET', '/api/nudge-check?date=2026-11-30', { cookie: h.cookie })).body;
  assert.equal((await check()).done, false);
  const changes = [{ opId: 'm1', kind: 'workout', id: 'w0', baseVersion: 0, at: Date.now(), ord: -1, data: { id: 'w0', d: '2026-11-30', entries: [] } }];
  const posted = await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes } });
  assert.deepEqual(posted.body.results.map(r => r.status), ['ok']);
  let got;
  for (let i = 0; i < 50; i++) {
    got = await check();
    if (got.done) break;
    await new Promise(res => setTimeout(res, 100));
  }
  assert.equal(got.done, true);
  assert.equal(got.rev, posted.body.cursor);
});

test('a device writes records one change at a time; a retry is answered the same', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  const change = { opId: 'dev1-1', kind: 'workout', id: 'w2', baseVersion: 0, at: Date.now(), data: { id: 'w2', d: '2026-12-02', entries: [] } };
  const one = await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes: [change, { opId: 'x' }] } });
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.results.map(r => r.status), ['ok', 'invalid']);
  assert.equal(one.body.results[0].version, 1);
  assert.equal(one.body.cursor, one.body.results[0].seq);
  assert.equal(typeof one.body.now, 'number');
  const again = await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes: [change] } });
  assert.deepEqual(again.body.results[0], one.body.results[0]);
  // A change made on the imported workout before any edit of it wins.
  const edit = await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes: [{ opId: 'dev2-1', kind: 'workout', id: 'w1', baseVersion: 0, at: 1, data: { id: 'w1', d: '2026-12-01', entries: [] } }] } });
  assert.equal(edit.body.results[0].status, 'ok');
  assert.equal((await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes: 'no' } })).status, 400);
  assert.equal((await h.req('POST', '/api/trpc/sync.push', { body: { changes: [] } })).status, 401);
});

test('the same push sent twice at once answers both with the stored result', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() } });
  await h.ready();
  for (let i = 0; i < 15; i++) {
    const changes = [1, 2, 3].map(n => ({ opId: `twin-${i}-${n}`, kind: 'workout', id: `t${i}-${n}`, baseVersion: 0, at: Date.now(), data: { id: `t${i}-${n}`, d: '2026-12-02', entries: [] } }));
    const send = () => h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes } });
    const [one, two] = await Promise.all([send(), send()]);
    assert.deepEqual([one.status, two.status], [200, 200], `round ${i}: ${JSON.stringify([one.body, two.body])}`);
    assert.deepEqual(one.body.results, two.body.results);
    assert.deepEqual(one.body.results.map(r => [r.status, r.version]), [['ok', 1], ['ok', 1], ['ok', 1]]);
  }
});

test('a device hears that the server was put back to an earlier backup, and its push writes nothing until it has read it', async t => {
  const url = await freshDb();
  const name = new URL(url).pathname.slice(1);
  const admin = async sql => {
    const { default: postgres } = await import('postgres');
    const c = postgres(pg.url, { max: 1 });
    await c.unsafe(sql);
    await c.end();
  };
  const run = async () => { const h = await startServer(t, { env: { DATABASE_URL: url } }); await h.ready(); return h; };
  const pull = (h, input) => h.req('GET', queryPath('sync.pull', input), { cookie: h.cookie }).then(r => r.body);
  const push = (h, input) => h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: input }).then(r => r.body);
  const change = (id, over = {}) => ({ opId: 'pb-' + id, kind: 'workout', id, baseVersion: 0, at: Date.now(), data: { id, d: '2026-12-02', entries: [] }, ...over });

  let h = await run();
  const first = await pull(h, { since: 0 });
  assert.ok(first.start);
  assert.equal(first.putBackTo, null);
  await h.stop();
  await admin(`create database ${name}_backup template ${name}`);

  h = await run(); // an ordinary restart
  const heard = { start: first.start, read: first.cursor };
  const sent = await push(h, { ...heard, changes: [change('w2')] });
  assert.deepEqual([sent.results[0].status, sent.putBackTo], ['ok', null]);
  assert.notEqual(sent.start, first.start);
  const now = { start: sent.start, read: sent.results[0].seq };
  assert.equal((await pull(h, { since: first.cursor, ...now })).putBackTo, null);
  await h.stop();

  await admin(`drop database ${name}`);
  await admin(`create database ${name} template ${name}_backup`);
  h = await run();
  const refused = await push(h, { ...now, changes: [change('w3')] });
  assert.deepEqual([refused.results, refused.putBackTo], [[], first.cursor]);
  const all = await pull(h, { since: 0, ...now });
  assert.equal(all.putBackTo, first.cursor);
  assert.deepEqual(all.records.filter(x => x.kind === 'workout').map(x => x.id), ['w1']);
  // Read anew, it goes on as usual; an app that says nothing of it is served as before.
  const again = await push(h, { start: all.start, read: all.cursor, changes: [change('w2', { opId: 'pb-again' })] });
  assert.deepEqual([again.results[0].status, again.putBackTo], ['ok', null]);
  assert.equal((await push(h, { changes: [change('w4')] })).results[0].status, 'ok');
});

test('the server switches kg and lb: once, for every device, and an assistant writes on it again in the new unit', async t => {
  const h = await startServer(t, { env: { DATABASE_URL: await freshDb() }, state: { ...DOC, exWeights: { squat: { w: 100 } } } });
  const first = (await h.ready()).body;
  const flip = (input, who = { cookie: h.cookie }) => h.req('POST', '/api/trpc/sync.switchUnit', { ...who, body: input });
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

  const pulled = (await h.req('GET', queryPath('sync.pull', { since: first.cursor, ...heard }), { cookie: h.cookie })).body;
  assert.deepEqual(pulled.records.map(r => r.id), ['unit', 'unitSet', ...pulled.records.slice(2).map(r => r.id)]);
  assert.equal(pulled.records[0].seq, answer.seq);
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
  const call = (input, who = { cookie: h.cookie }) => h.req('POST', '/api/trpc/sync.exchange', { ...who, body: { unit: 'kg', since: 0, edits: [], ...input } });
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

  // The server's own readers see it, and an old app's pull and push go on beside it.
  assert.equal((await h.req('GET', '/api/nudge-check?date=2026-11-30', { cookie: h.cookie })).body.done, true);
  const pulled = (await h.req('GET', queryPath('sync.pull', { since: all.cursor }), { cookie: h.cookie })).body;
  assert.deepEqual(pulled.records.map(r => [r.id, r.version]), [['w0', 1]]);
  const changes = [{ opId: 'old-1', kind: 'workout', id: 'w0', baseVersion: 1, at: at + 1, ord: -1, data: { ...w0.data, note: 'old app' } }];
  assert.equal((await h.req('POST', '/api/trpc/sync.push', { cookie: h.cookie, body: { changes } })).body.results[0].status, 'ok');
  const lost = (await call({ since: sent.cursor, ...heard, edits: [w0] })).body;
  assert.deepEqual([lost.written, lost.records.map(r => [r.id, r.at, r.data.note])], [0, [['w0', at + 1, 'old app']]]);

  // A server that knows nothing of what the device heard answers from the first record on.
  const back = (await call({ since: 999999, start: 'another', read: 999999 })).body;
  assert.notEqual(back.putBackTo, null);
  assert.ok(back.records.some(r => r.id === 'w1'));
});
