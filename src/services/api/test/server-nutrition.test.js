/* Nutrition inside this API (nutrition.ts, docs/ARCHITECTURE.md): the owner signs in here once and
   reaches food on the same database; nobody else does. Real server.ts in a child, the run's shared Postgres. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../password.ts';
import { boundPort, rpcPath, queryPath } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const GOOD = 'correct horse battery 1';

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-nutrition-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const owner = { id: 'o1', name: 'Olga', created: new Date().toISOString(), admin: true, owner: true, pw: { h: await hashPassword(GOOD), set: new Date().toISOString() } };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [owner], subs: [] }));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, ADMIN_SOCKET_DIR: path.join(dataDir, 'sock'), ...env },
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.req = async (method, p, { body, cookie, headers = {} } = {}) => {
    const r = await fetch(api + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const set = r.headers.getSetCookie();
    return { status: r.status, body: json, setCookie: set, cookie: set.find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'))?.split(';')[0] };
  };
  h.cookie = (await h.req('POST', '/api/login/password', { body: { password: GOOD } })).cookie;
  assert.ok(h.cookie, 'signed in');
  const trpc = r => ({ ...r, body: r.status === 200 ? r.body.result.data : r.body.error?.data });
  h.food = async (proc, input) => trpc(await h.req('GET', queryPath('food.' + proc, input), { cookie: h.cookie }));
  h.write = async (proc, input) => trpc(await h.req('POST', rpcPath('food.' + proc), { cookie: h.cookie, body: input }));
  // The nutrition API migrates in the background: 503 until it is ready.
  h.ready = async () => {
    for (let i = 0; i < 200; i++) {
      const r = await h.food('me.get');
      if (r.status !== 503) return r;
      await new Promise(res => setTimeout(res, 100));
    }
    throw new Error('nutrition never got ready:\n' + h.log);
  };
  return h;
}

test('the owner logs food, reads the day back and downloads the export', async t => {
  const h = await startServer(t);
  const me = await h.ready();
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.ok(me.body.user.id, 'nutrition has its one local user');
  assert.equal(me.body.user.passwordHash, undefined);

  const date = '2026-12-14';
  const add = await h.write('diary.add', { date, mealSlot: 'breakfast', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Porridge', nutrients: { energy: 350 } } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const read = await h.food('diary.day', { date });
  assert.equal(read.status, 200);
  assert.match(JSON.stringify(read.body), /Porridge/);

  const EXPORT = '/api/nutrition/v1/me/export';
  const file = async q => {
    const r = await fetch(h.api + EXPORT + q, { headers: { Cookie: h.cookie } });
    return { status: r.status, type: r.headers.get('content-type'), as: r.headers.get('content-disposition'), text: await r.text() };
  };
  const all = await file('');
  assert.equal(all.status, 200, all.text);
  assert.match(all.type, /^application\/json/);
  assert.match(all.as, /filename="forklift-food-\d{4}-\d\d-\d\d\.json"/);
  assert.equal(JSON.parse(all.text).diary[0].name, 'Porridge');
  const csv = await file('?format=csv&kind=diary');
  assert.match(csv.type, /^text\/csv/);
  assert.match(csv.as, /forklift-food-diary-/);
  assert.match(csv.text, /Porridge/);
  const bad = await h.req('GET', EXPORT + '?format=csv&kind=passwords', { cookie: h.cookie });
  assert.deepEqual([bad.status, bad.body.code], [400, 'bad_kind']);
  // A signed-out caller is refused; nutrition's own session cookie of old means nothing here.
  assert.equal((await h.req('GET', EXPORT)).status, 401);
  assert.equal((await h.req('GET', EXPORT, { headers: { Cookie: 'on_session=x' } })).status, 401);
  // The rest of nutrition's old routes are gone.
  for (const [m, p] of [['GET', 'me'], ['GET', 'foods'], ['GET', 'diary/' + date], ['POST', 'diary/entries'], ['DELETE', 'me'], ['POST', 'me/export'], ['GET', 'auth/login']])
    assert.equal((await h.req(m, '/api/nutrition/v1/' + p, { cookie: h.cookie, body: m === 'GET' ? undefined : {} })).status, 404, `${m} ${p}`);
});

// One set of body data (docs/design/SYNC.md): nutrition reads the gym's weigh-ins and day
// note, and does not keep its own.
test('nutrition reads the weigh-ins and the day note the app syncs as gym records', async t => {
  const h = await startServer(t);
  await h.ready();
  const at = Date.now();
  const sync = await h.req('POST', rpcPath('sync.exchange'), {
    cookie: h.cookie,
    body: { unit: 'kg', since: 0, edits: [
      { kind: 'weigh_in', id: 'a', at, data: { id: 'a', d: '2026-12-10', at: '07:00', w: 81.4, t: 1 } },
      { kind: 'day_note', id: '2026-12-10', at, data: { tag: 'sick', text: 'Flu', _ts: at } },
    ] },
  });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  const day = await h.food('diary.day', { date: '2026-12-10' });
  assert.equal(day.body.note, 'Flu');
  const hist = await h.food('analytics.history', { from: '2026-12-01', to: '2026-12-14' });
  assert.equal(hist.status, 200, JSON.stringify(hist.body));
  assert.deepEqual(hist.body.bodyWeights, [{ date: '2026-12-10', weightKg: 81.4 }]);
});

// Targets and the weekly check-in: training-day targets, the
// lifts next to the diet and the goal weight come straight from the gym's records.
test('training-day targets, the check-in\'s lifts and the goal weight read the gym\'s records', async t => {
  const h = await startServer(t);
  await h.ready();
  const DAY = 86_400_000;
  const iso = n => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
  const at = Date.now();
  const bench = kg => [{ id: '0025', sets: [{ w: kg, r: 5, done: true }] }];
  const workouts = [[-25, 100], [-18, 101], [-9, 95], [-2, 96], [0, 96]].map(([n, kg], i) =>
    ({ kind: 'workout', id: 'wk' + i, at, ord: i, movedAt: at, data: { id: 'wk' + i, d: iso(n), start: at - 3_600_000, end: at, name: 'Push', entries: bench(kg) } }));
  const sync = await h.req('POST', rpcPath('sync.exchange'), {
    cookie: h.cookie,
    body: { unit: 'kg', since: 0, edits: [
      { kind: 'setting', id: 'targetW', at, data: 75 },
      { kind: 'setting', id: 'sex', at, data: 'female' },
      ...workouts,
    ] },
  });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));

  const put = await h.write('targets.set', { effectiveFrom: iso(-60), targets: { energy: 2000, protein: 150, carbohydrate: 200, fat: 70 } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const patch = await h.write('me.update', { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));

  // today has a finished workout: a training day; yesterday has none and no plan: a rest day
  const today = await h.food('targets.get', { date: iso(0) });
  assert.deepEqual(today.body.day, { training: true, delta: 200 });
  assert.equal(today.body.current.energy, 2200);
  const rest = await h.food('targets.get', { date: iso(-1) });
  assert.equal(rest.body.day.training, false);
  assert.ok(rest.body.current.energy < 2000);

  const ci = await h.food('checkIn.get', { date: iso(0) });
  assert.equal(ci.status, 200, JSON.stringify(ci.body));
  assert.equal(ci.body.goalKg, 75);
  assert.equal(ci.body.training.verdict, 'slipping');
  assert.equal(ci.body.training.trends[0].key, 'bench');
});

// A loop runs, and the weekdays saved from before it are still there (#611): every day of the week, so any day tells.
test('training-day targets go by the loop that runs, not by the weekdays from before it', async t => {
  const h = await startServer(t);
  await h.ready();
  const iso = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const at = Date.now();
  let since = 0;
  const sync = async edits => {
    const r = await h.req('POST', rpcPath('sync.exchange'), { cookie: h.cookie, body: { unit: 'kg', since, edits } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    since = r.body.cursor;
  };
  const setting = (id, data) => ({ kind: 'setting', id, at: Date.now(), data });
  const day = async n => (await h.food('targets.get', { date: iso(n) })).body.day;
  await sync([
    ...['a', 'b'].map((id, i) => ({ kind: 'routine', id, at, ord: i, movedAt: at, data: { id, name: id, ex: [] } })),
    setting('week', Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ['a']]))),
    setting('tz', 'UTC'),
    setting('weekTarget', 5),
    setting('rotation', { id: 'r', sequence: ['a', 'b'], label: '' }),
    setting('queue', { ids: ['a', 'b'], since: at, startsOn: iso(0), label: '', rotationId: 'r' }),
    setting('dayPlan', { [iso(1)]: 'b' }),
  ]);
  await h.write('targets.set', { effectiveFrom: iso(-60), targets: { energy: 2000, carbohydrate: 200 } });
  await h.write('me.update', { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 100 } } });
  assert.deepEqual(await day(0), { training: false, delta: -250 }, 'nothing trained yet');
  assert.deepEqual(await day(1), { training: true, delta: 100 }, 'set by hand');
  await sync([{ kind: 'workout', id: 'w', at, ord: 0, movedAt: at, data: { id: 'w', d: iso(0), start: at + 1, end: at + 2, name: 'b', routineIds: ['b'], entries: [] } }]);
  assert.deepEqual(await day(0), { training: true, delta: 100 }, 'trained');
  await sync([setting('queue', null), setting('scheduleMode', 'week')]);
  assert.equal((await day(1)).training, true, 'the weekdays are the plan again');
});

test('a new server seeds the bundled food catalogue once, in the background', async t => {
  const h = await startServer(t, { NUTRITION_SEED_ON_START: '1' });
  await h.ready();
  let found = null;
  for (let i = 0; i < 300 && !found?.length; i++) {
    const r = await h.food('foods.search', { q: 'egg' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    found = r.body.items;
    if (!found?.length) await new Promise(res => setTimeout(res, 100));
  }
  assert.ok(found?.length, 'USDA foods are searchable:\n' + h.log);
  assert.match(h.log, /seeded USDA Foundation Foods: \d+ records/);
});
