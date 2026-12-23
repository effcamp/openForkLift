/* tokenHealth.* and the export over the real server.ts (docs/HEALTH_DATA.md): what a token with `health`,
   with `cycle` and with neither gets, and that nobody else gets anything. All data is made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONTRACT } from '@forklift/contract/breaking';
import { boundPort, tokenFor, withSessions, recordsReady, rpcQuery, rpcMutate } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANA = 'u_ana', BEA = 'u_bea';
const as = uid => ({ Authorization: `Bearer ${tokenFor(`${uid}:${Date.now() + 86400000}:0`)}` });
const WATCH = 'com.example.watch';
// Local times in Halifax (-3 in June).
const at = (d, h, m = 0) => Date.UTC(2026, 5, d, h + 3, m);
let n = 0;
const rec = (type, start, end, data, over = {}) => ({ id: `r${++n}`, type, origin: WATCH, start, end, zoneOffset: -10800, modified: start, data, ...over });
const beats = (start, count) => rec('HeartRate', start, start + count * 60000, { samples: Array.from({ length: count }, (_, i) => [start + i * 60000, 50 + i % 10]) });

const SAMPLE = () => [
  rec('SleepSession', at(3, 23, 30), at(4, 7), { stages: [{ start: at(3, 23, 30), end: at(4, 6), stage: 4 }, { start: at(4, 6), end: at(4, 7), stage: 5 }] }),
  beats(at(4, 0), 120), beats(at(4, 2), 120),
  rec('StepsDaily', at(4, 0), at(5, 0), { day: '2026-06-04', count: 8000 }, { origin: 'healthconnect.aggregate' }),
  rec('Weight', at(4, 7, 5), null, { kg: 80.123 }),
  rec('ExerciseSession', at(4, 17), at(4, 18), { exerciseType: 70, title: 'Secret run' }),
  rec('MenstruationPeriod', at(4, 0), at(6, 0), {}),
  rec('TotalCaloriesBurned', at(4, 0), at(4, 12), { kcal: 1000 }),
];

async function startServer(t, env = {}, records = SAMPLE(), profile = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-healthread-'));
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: ANA, name: 'Ana', created: now, admin: true, owner: true }, { id: BEA, name: 'Bea', created: now }], creds: [], subs: [],
  })));
  fs.writeFileSync(path.join(dataDir, `state-${ANA}.json`), JSON.stringify({ unit: 'kg', tz: 'America/Halifax', workouts: [], routines: [], ...profile }));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', ...env },
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.base = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.base, as(ANA));
  for (let i = 0; i < records.length; i += 500) {
    const sent = await rpcMutate(h.base, `health.upload?contract=${CONTRACT}`, { source: 'phone-one', stream: 'All', from: i ? `c${i}` : null, to: `c${i + 500}`, records: records.slice(i, i + 500), deleted: [] }, as(ANA));
    assert.equal(sent.body.applied, true);
  }
  h.token = async (scopes, uid = ANA) => {
    const made = await rpcMutate(h.base, 'tokens.create', { name: 'x', scopes }, { ...as(uid), 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return { Authorization: `Bearer ${made.body.token}` };
  };
  h.ask = (name, input, headers) => rpcQuery(h.base, `tokenHealth.${name}`, input, headers);
  h.export = (q, headers) => fetch(`${h.base}/api/health-records/export${q}`, { headers });
  return h;
}
const RANGE = { from: '2026-06-01', to: '2026-06-30' };
const CALLS = [['overview', undefined], ['days', RANGE], ['day', { date: '2026-06-04' }], ['samples', RANGE], ['records', { type: 'Weight', ...RANGE }]];

test('only a token with the scope reads anything, and only the owner’s own', async t => {
  const h = await startServer(t);
  const everythingElse = await h.token({ workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', nutrition: 'apply', reports: 'apply' });
  const bea = await h.token({ health: 'view', cycle: 'view' }, BEA);
  const ended = await h.token({ health: 'view' });
  const mine = (await rpcQuery(h.base, 'tokens.list', undefined, as(ANA))).body.tokens.find(x => x.scopes.health === 'view');
  await rpcMutate(h.base, 'tokens.revoke', { id: mine.id }, { ...as(ANA), 'Sec-Fetch-Site': 'same-origin' });
  const who = [
    ['nobody', {}, 401, 'token-invalid'], ['the owner’s session', as(ANA), 401, 'token-invalid'], ['a revoked token', ended, 401, 'token-invalid'],
    ['a token with every other category', everythingElse, 403, 'scope'], ['another profile’s token', bea, 403, undefined],
  ];
  for (const [name, headers, status, code] of who) {
    for (const [proc, input] of CALLS) {
      const r = await h.ask(proc, input, headers);
      assert.deepEqual([r.status, r.body.code], [status, code], [name, proc].join(': '));
      assert.doesNotMatch(JSON.stringify(r.body), /example|80\.1/);
    }
    const file = await h.export('', headers);
    assert.equal(file.status, status, `${name}: export`);
    assert.equal(file.headers.get('content-type'), 'application/json');
  }
  assert.match((await h.ask('days', RANGE, everythingElse)).body.error, /may not see health data/);
  // Reading only: the phone's own call takes no token, not even this one.
  const holds = await h.token({ health: 'apply', cycle: 'apply' });
  assert.equal((await rpcMutate(h.base, `health.upload?contract=${CONTRACT}`, { source: 'phone-one', stream: 'All', from: 'c500', to: 'c2', records: [], deleted: ['r1'] }, holds)).status, 401);
  assert.deepEqual((({ health, cycle }) => ({ health, cycle }))((await rpcQuery(h.base, 'tokenData.me', undefined, holds)).body.token.scopes), { health: 'view', cycle: 'view' });
  // The profile document stays without it.
  assert.doesNotMatch(JSON.stringify((await rpcQuery(h.base, 'tokenData.get', undefined, holds)).body), /com\.example\.watch/);
});

test('health and cycle tracking are apart in every call', async t => {
  const h = await startServer(t);
  const health = await h.token({ health: 'view' }), cycle = await h.token({ cycle: 'view' });
  const a = (await h.ask('overview', undefined, health)).body;
  assert.doesNotMatch(JSON.stringify(a.types), /Menstru/);
  assert.deepEqual(a.notIncluded, ['cycle tracking']);
  const c = (await h.ask('overview', undefined, cycle)).body;
  assert.deepEqual(c.types.map(x => x.type), ['MenstruationPeriod']);
  const refused = await h.ask('records', { type: 'MenstruationPeriod', ...RANGE }, health);
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [403, 'scope', 'this token may not see cycle tracking']);
  for (const [call, input] of CALLS.slice(1)) assert.equal((await h.ask(call, input, cycle)).status, 403, call);
  assert.equal((await h.ask('records', { type: 'MenstruationPeriod', ...RANGE }, cycle)).body.records.length, 1);

  const types = async r => [...new Set((await r.text()).trim().split('\n').map(l => JSON.parse(l).type))];
  assert.ok(!(await types(await h.export('', health))).includes('MenstruationPeriod'));
  assert.deepEqual(await types(await h.export('', cycle)), ['MenstruationPeriod']);
  assert.equal((await h.export('?type=Weight,MenstruationPeriod', health)).status, 403, 'one that is not allowed refuses the file');
});

// What the app's scale saved is on the weigh-ins, and may never have been in Health Connect.
test('the weight and what a scale measured are the log’s, as far as the token may see them', async t => {
  const body = { fat: 20.4, lean: 63.7, bone: 3.2, water: 45.1, bmr: 1732, muscle: 43, ohm: 500 };
  const reading = (d, h, w, more) => ({ id: `s${d}${h}`, d: `2026-06-0${d}`, at: `0${h}:00`, w, t: at(d, h), src: 'scale', seen: { t: at(d, h), kg: w / 2.2046226218 }, ...more });
  const day = (d, ins) => ({ d: `2026-06-0${d}`, w: ins[0].w, t: ins[0].t, ins });
  const OTHER = 'com.example.other';
  const h = await startServer(t, {}, [...SAMPLE(), rec('Weight', at(5, 7), null, { kg: 80.4 }), rec('BodyFat', at(4, 7, 5), null, { percent: 23 }, { origin: OTHER })], {
    unit: 'lb', bodyweight: [day(4, [reading(4, 7, 177, { body }), reading(4, 9, 178, { body: { fat: 22 } })])],
    // Of the health hub, on a day without a weigh-in.
    bodyComp: { f: { k: 'fat', v: 21, t: at(3, 7), d: '2026-06-03', src: 'hc' } },
  });
  const LOG = 'io.github.effcamp.forklift';
  const days = async (scopes, more) => (await h.ask('days', { from: '2026-06-03', to: '2026-06-05', ...more }, await h.token({ health: 'view', ...scopes }))).body;

  const all = await days({ bodyweight: 'view', measurements: 'view' });
  const [third, fourth, fifth] = all.days;
  assert.equal(third.bodyFatPercent, 21);
  const { weightKg, bodyFatPercent, leanMassKg, boneMassKg, bodyWaterKg, basalKcalPerDay } = fourth;
  assert.deepEqual([weightKg, bodyFatPercent, leanMassKg, boneMassKg, bodyWaterKg, basalKcalPerDay], [80.29, 20.4, 63.7, 3.2, 45.1, 1732]);
  assert.equal(all.sources.bodyFatPercent, LOG);
  // A day the log does not have is still the hub's.
  assert.deepEqual([fifth.weightKg, fifth.apps?.weightKg ?? all.sources.weightKg], [80.4, WATCH]);

  // Another app by name goes first, where it has something.
  const other = await days({ bodyweight: 'view', measurements: 'view' }, { app: OTHER });
  assert.deepEqual([other.days[1].bodyFatPercent, other.days[0].bodyFatPercent, other.days[1].weightKg], [23, 21, 80.29]);

  const none = await days({});
  assert.deepEqual([none.days[1].weightKg, none.days[1].bodyFatPercent, none.days[1].leanMassKg, none.sources.weightKg], [80.12, 23, undefined, WATCH]);
  const weight = await days({ bodyweight: 'view' });
  assert.deepEqual([weight.days[1].weightKg, weight.days[1].bodyFatPercent, weight.days[0].bodyFatPercent], [80.29, 23, undefined]);

  const one = (await h.ask('day', { date: '2026-06-04' }, await h.token({ health: 'view', measurements: 'view' }))).body;
  // The weight follows from what is on the weigh-in, so that takes both.
  assert.deepEqual([one.day.weightKg, one.day.leanMassKg, one.day.bodyFatPercent], [80.12, undefined, 23]);
  assert.equal((await days({ measurements: 'view' })).days[0].bodyFatPercent, 21, 'of the hub, on no weigh-in');
});

test('what is there, the days, last night’s heart rate and the records', async t => {
  const h = await startServer(t);
  const token = await h.token({ health: 'view' });
  const o = (await h.ask('overview', undefined, token)).body;
  const heart = o.types.find(x => x.type === 'HeartRate');
  assert.deepEqual([heart.records, heart.days, heart.sampleUnit, heart.apps[0].app], [2, 1, 'bpm', WATCH]);
  assert.equal(heart.first, '2026-06-04T00:00:00-03:00');
  assert.equal(o.timeZone, 'America/Halifax');

  const d = (await h.ask('days', { from: '2026-06-03', to: '2026-06-05' }, token)).body;
  assert.deepEqual(d.days[0], { day: '2026-06-03' }, 'nothing measured: nothing said');
  const { workouts, ...day } = d.days[1];
  assert.deepEqual(day, {
    day: '2026-06-04', partial: true, nightHeartRateBpm: 54.5, steps: 8000, totalKcal: 1000, totalKcalMinutes: 720, weightKg: 80.12,
    heartRateAverageBpm: 54.5, heartRateMinBpm: 50, heartRateMaxBpm: 59, heartRateSamples: 240,
    sleepStart: '2026-06-03T23:30:00-03:00', sleepEnd: '2026-06-04T07:00:00-03:00', asleepMinutes: 450, inBedMinutes: 450,
    awakeMinutes: 0, lightMinutes: 390, deepMinutes: 60, remMinutes: 0, sleepParts: 1, workoutMinutes: 60,
  });
  assert.deepEqual(workouts, [{ start: '2026-06-04T17:00:00-03:00', kind: 'strength training', title: 'Secret run', minutes: 60, app: WATCH }]);
  assert.equal(d.sources.weightKg, WATCH);
  const long = (await h.ask('days', { from: '2024-01-01', to: '2026-06-05' }, token)).body;
  assert.deepEqual([long.days.length, long.to, long.next], [400, '2025-02-03', '2025-02-04']);

  const one = (await h.ask('day', { date: '2026-06-04' }, token)).body;
  assert.deepEqual(one.day, { ...day, workouts });
  assert.deepEqual(one.sleep, [{ start: '2026-06-03T23:30:00-03:00', end: '2026-06-04T07:00:00-03:00', stages: [
    { start: '2026-06-03T23:30:00-03:00', end: '2026-06-04T06:00:00-03:00', name: 'light' }, { start: '2026-06-04T06:00:00-03:00', end: '2026-06-04T07:00:00-03:00', name: 'deep' },
  ] }]);
  assert.deepEqual(one.heartRateByHour.map(x => [x.hour, x.average, x.count]), [[0, 54.5, 60], [1, 54.5, 60], [2, 54.5, 60], [3, 54.5, 60]]);
  assert.deepEqual((await h.ask('day', { date: '2026-06-10' }, token)).body, { timeZone: 'America/Halifax', day: { day: '2026-06-10' }, sources: {}, sleep: [], heartRateByHour: [] });
  for (const bad of [{ date: '9999-12-31' }, { date: '0000-01-01' }, { date: '2026-06-04', app: 'a\0b' }]) assert.equal((await h.ask('day', bad, token)).status, 400);

  const night = { from: '2026-06-03T23:00', to: '2026-06-04T07:00' };
  const buckets = (await h.ask('samples', { ...night, bucketMinutes: 60 }, token)).body;
  assert.deepEqual(buckets.samples[0], { at: '2026-06-04T00:00:00-03:00', value: 54.5, min: 50, max: 59, count: 60 });
  assert.deepEqual([buckets.samples.length, buckets.app, buckets.next], [4, WATCH, null]);
  const raw = (await h.ask('samples', { ...night, bucketMinutes: 0, limit: 100 }, token)).body;
  assert.deepEqual([raw.samples.length, raw.samples[1], raw.next], [100, { at: '2026-06-04T00:01:00-03:00', value: 51 }, '2026-06-04T01:40:00-03:00']);
  assert.equal((await h.ask('samples', { type: 'Weight', ...night }, token)).status, 400);

  const sleep = (await h.ask('records', { type: 'SleepSession', from: '2026-06-03', to: '2026-06-03' }, token)).body.records[0];
  assert.deepEqual([sleep.app, sleep.end, sleep.data.stages[1].name], [WATCH, '2026-06-04T07:00:00-03:00', 'deep']);
  for (const bad of [{ type: 'Nope' }, { type: 'constructor' }, { type: 'Weight', from: 'soon' }, { type: 'Weight', cursor: 'x' }, { type: 'Weight', limit: 501 }])
    assert.equal((await h.ask('records', { ...RANGE, ...bad }, token)).status, 400, JSON.stringify(bad));
  assert.doesNotMatch(h.log, /Secret run|80\.12|com\.example\.watch/);
});

test('the export streams every record once, narrowed as asked, and packed when the client takes it', async t => {
  const many = Array.from({ length: 2300 }, (_, i) => rec('Weight', at(1, 0) + (i >> 1) * 60000, null, { kg: i }));
  const h = await startServer(t, {}, [...many, ...SAMPLE()]);
  const token = await h.token({ health: 'view' });
  const lines = async q => { const r = await h.export(q, token); assert.equal(r.status, 200); return (await r.text()).split('\n').filter(Boolean).map(l => JSON.parse(l)); };
  const all = await lines('?type=Weight');
  assert.equal(all.length, 2301);
  assert.equal(new Set(all.map(r => r.id)).size, 2301);
  assert.equal((await lines('?type=Weight&from=2026-06-04&to=2026-06-04')).length, 1);
  assert.deepEqual((await lines('?type=Weight&app=com.example.none')), []);
  const r = await h.export('?type=Weight', { ...token, 'Accept-Encoding': 'gzip' });
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  assert.match(r.headers.get('content-type'), /ndjson/);
  await r.text();
  for (const bad of ['?from=never', '?to=9999-12-31', '?app=a%00b']) assert.equal((await h.export(bad, token)).status, 400, bad);
  // Somebody who goes away does not keep one of the two places.
  for (let i = 0; i < 4; i++) {
    const stop = new AbortController();
    const r2 = await fetch(`${h.base}/api/health-records/export`, { headers: token, signal: stop.signal });
    assert.equal(r2.status, 200);
    stop.abort();
    await new Promise(res => setTimeout(res, 100));
  }
  assert.equal((await lines('')).length, 2307);
});

test('a failed read says nothing of the data, not even in the log', async t => {
  const h = await startServer(t);
  const token = await h.token({ health: 'view' });
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(h.dataDir) });
  await c.connect();
  await c.query('alter table health.records rename column data to secret_data');
  await c.end();
  const r = await h.ask('records', { type: 'Weight', ...RANGE }, token);
  assert.deepEqual([r.status, r.body.error], [500, 'server error']);
  assert.equal((await h.export('', token)).status, 500);
  assert.match(h.log, /health records: the database refused \(42703\)/);
  assert.doesNotMatch(h.log, /secret_data/);
});
