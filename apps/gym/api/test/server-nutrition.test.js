/* Nutrition's route handlers served by this API (nutrition.ts, docs/WAVE3.md step 2.4): the owner
   signs in here once and reaches /api/nutrition/v1/* on the same database; nobody else does, and
   nutrition's own sign-in is not there. Real server.ts in a child, the run's shared Postgres. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../password.ts';
import { boundPort } from './helpers.mjs';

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
  const api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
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
  // The nutrition API migrates in the background: 503 until it is ready.
  h.ready = async () => {
    for (let i = 0; i < 200; i++) {
      const r = await h.req('GET', '/api/nutrition/v1/me', { cookie: h.cookie });
      if (r.status !== 503) return r;
      await new Promise(res => setTimeout(res, 100));
    }
    throw new Error('nutrition never got ready:\n' + h.log);
  };
  return h;
}

test('the owner logs food through /api/nutrition/v1 and reads the day back', async t => {
  const h = await startServer(t);
  const me = await h.ready();
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.ok(me.body.user.id, 'nutrition has its one local user');
  assert.equal(me.body.user.passwordHash, undefined);

  const day = '2026-12-14';
  const add = await h.req('POST', '/api/nutrition/v1/diary/entries', {
    cookie: h.cookie,
    body: { date: day, mealSlot: 'breakfast', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Porridge', nutrients: { energy: 350 } } },
  });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.deepEqual(add.setCookie, [], 'no cookie of nutrition\'s own');

  const read = await h.req('GET', `/api/nutrition/v1/diary/${day}`, { cookie: h.cookie });
  assert.equal(read.status, 200);
  assert.match(JSON.stringify(read.body), /Porridge/);

  // A path segment reaches the handler as its param; a bad one is the handler's own 400.
  const bad = await h.req('GET', '/api/nutrition/v1/diary/yesterday', { cookie: h.cookie });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'invalid_date');
});

test('nobody but the signed-in owner gets in, and what the one API does not serve is a 404', async t => {
  const h = await startServer(t);
  await h.ready();
  assert.equal((await h.req('GET', '/api/nutrition/v1/me')).status, 401, 'no session');
  // nutrition's own session cookie means nothing here.
  assert.equal((await h.req('GET', '/api/nutrition/v1/me', { headers: { Cookie: 'on_session=x' } })).status, 401);
  // A write from another site is refused before any handler runs.
  const forged = await h.req('POST', '/api/nutrition/v1/diary/entries', { cookie: h.cookie, headers: { 'Sec-Fetch-Site': 'cross-site' }, body: {} });
  assert.equal(forged.status, 403);
  for (const p of ['/api/nutrition/v1/auth/login', '/api/nutrition/v1/admin/invites', '/api/nutrition/v1/integration/summary', '/api/nutrition/v1/me/passkeys', '/api/nutrition/v1/nope']) {
    assert.equal((await h.req('GET', p, { cookie: h.cookie })).status, 404, p);
  }
  // Deleting the account is not served (it went with the gym's).
  assert.equal((await h.req('DELETE', '/api/nutrition/v1/me', { cookie: h.cookie, body: {} })).status, 405);
});

// One set of body data (docs/WAVE3.md, step 2.2): nutrition reads the gym's weigh-ins and day
// note, and does not keep its own.
test('nutrition reads the weigh-ins and the day note the app syncs as gym records', async t => {
  const h = await startServer(t);
  await h.ready();
  const at = Date.now();
  const sync = await h.req('POST', '/api/trpc/sync.push', {
    cookie: h.cookie,
    body: { changes: [
      { opId: 'u1', kind: 'setting', id: 'unit', baseVersion: 0, at, data: 'kg' },
      { opId: 'w1', kind: 'weigh_in', id: '2026-12-10|1', baseVersion: 0, at, ord: 0, data: { d: '2026-12-10', w: 81.4, t: 1 } },
      { opId: 'n1', kind: 'day_note', id: '2026-12-10', baseVersion: 0, at, data: { tag: 'sick', text: 'Flu', _ts: at } },
    ] },
  });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  const day = await h.req('GET', '/api/nutrition/v1/diary/2026-12-10', { cookie: h.cookie });
  assert.equal(day.body.note, 'Flu');
  const hist = await h.req('GET', '/api/nutrition/v1/analytics/history?from=2026-12-01&to=2026-12-14', { cookie: h.cookie });
  assert.equal(hist.status, 200, JSON.stringify(hist.body));
  assert.deepEqual(hist.body.bodyWeights, [{ date: '2026-12-10', weightKg: 81.4 }]);
  for (const [m, p] of [['POST', '/api/nutrition/v1/body-weights'], ['GET', '/api/nutrition/v1/measurements'], ['PUT', '/api/nutrition/v1/diary/2026-12-10/note']]) {
    assert.equal((await h.req(m, p, { cookie: h.cookie, body: m === 'GET' ? undefined : {} })).status, 404, `${m} ${p}`);
  }
});

// Targets and the weekly check-in (docs/WAVE3.md, step 3, area 6): training-day targets, the
// lifts next to the diet and the goal weight come straight from the gym's records.
test('training-day targets, the check-in\'s lifts and the goal weight read the gym\'s records', async t => {
  const h = await startServer(t);
  await h.ready();
  const DAY = 86_400_000;
  const iso = n => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
  const at = Date.now();
  const bench = kg => [{ id: '0025', sets: [{ w: kg, r: 5, done: true }] }];
  const workouts = [[-25, 100], [-18, 101], [-9, 95], [-2, 96], [0, 96]].map(([n, kg], i) =>
    ({ opId: 'wk' + i, kind: 'workout', id: 'wk' + i, baseVersion: 0, at, ord: i, data: { id: 'wk' + i, d: iso(n), start: at - 3_600_000, end: at, name: 'Push', entries: bench(kg) } }));
  const sync = await h.req('POST', '/api/trpc/sync.push', {
    cookie: h.cookie,
    body: { changes: [
      { opId: 's1', kind: 'setting', id: 'unit', baseVersion: 0, at, data: 'kg' },
      { opId: 's2', kind: 'setting', id: 'targetW', baseVersion: 0, at, data: 75 },
      { opId: 's3', kind: 'setting', id: 'sex', baseVersion: 0, at, data: 'female' },
      ...workouts,
    ] },
  });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));

  const put = await h.req('PUT', '/api/nutrition/v1/me/targets', { cookie: h.cookie, body: { effectiveFrom: iso(-60), targets: { energy: 2000, protein: 150, carbohydrate: 200, fat: 70 } } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const patch = await h.req('PATCH', '/api/nutrition/v1/me', { cookie: h.cookie, body: { settings: { dayTargets: { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 } } } });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));

  // today has a finished workout: a training day; yesterday has none and no plan: a rest day
  const today = await h.req('GET', `/api/nutrition/v1/me/targets?date=${iso(0)}`, { cookie: h.cookie });
  assert.deepEqual(today.body.day, { training: true, delta: 200 });
  assert.equal(today.body.current.energy, 2200);
  const rest = await h.req('GET', `/api/nutrition/v1/me/targets?date=${iso(-1)}`, { cookie: h.cookie });
  assert.equal(rest.body.day.training, false);
  assert.ok(rest.body.current.energy < 2000);

  const ci = await h.req('GET', `/api/nutrition/v1/checkin?date=${iso(0)}`, { cookie: h.cookie });
  assert.equal(ci.status, 200, JSON.stringify(ci.body));
  assert.equal(ci.body.goalKg, 75);
  assert.equal(ci.body.training.verdict, 'slipping');
  assert.equal(ci.body.training.trends[0].key, 'bench');
});

test('a new server seeds the bundled food catalogue once, in the background', async t => {
  const h = await startServer(t, { NUTRITION_SEED_ON_START: '1' });
  await h.ready();
  let found = null;
  for (let i = 0; i < 300 && !found?.length; i++) {
    const r = await h.req('GET', '/api/nutrition/v1/foods?q=egg', { cookie: h.cookie });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    found = r.body.items ?? r.body.foods ?? r.body;
    if (!found?.length) await new Promise(res => setTimeout(res, 100));
  }
  assert.ok(found?.length, 'USDA foods are searchable:\n' + h.log);
  assert.match(h.log, /seeded USDA Foundation Foods: \d+ records/);
});
