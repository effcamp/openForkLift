/* health.heart, heartDays and heartDay over the real server.ts (docs/HEALTH_DATA.md, Heart rate zones): what the app's
   own pages get, one app for each day, lifting counted once, and that nobody but the owner's session gets anything.
   All data is made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONTRACT } from '@forklift/contract/breaking';
import { seedProfile, boundPort, tokenFor, withSessions, recordsReady, rpcQuery, rpcMutate } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANA = 'u_ana', BEA = 'u_bea';
const as = uid => ({ Authorization: `Bearer ${tokenFor(`${uid}:${Date.now() + 86400000}:0`)}` });
const WATCH = 'com.example.watch', BAND = 'com.example.band';
const MIN = 60000;
// Local times in Halifax (-3 in June).
const at = (d, h, m = 0) => Date.UTC(2026, 5, d, h + 3, m);
let n = 0;
const rec = (type, start, end, data, over = {}) => ({ id: `r${++n}`, type, origin: WATCH, start, end, zoneOffset: -10800, modified: start, data, ...over });
/** One reading a minute. */
const beats = (start, minutes, bpm, over) => rec('HeartRate', start, start + (minutes - 1) * MIN, { samples: Array.from({ length: minutes }, (_, i) => [start + i * MIN, bpm]) }, over);
const LIMITS = [110, 130, 160];

async function startServer(t, records, profile = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-heart-'));
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: ANA, name: 'Ana', created: now, admin: true, owner: true }, { id: BEA, name: 'Bea', created: now }], creds: [], subs: [],
  })));
  await seedProfile(dataDir, { unit: 'kg', tz: 'America/Halifax', workouts: [], routines: [], ...profile });
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080' },
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.base = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(h.base, as(ANA));
  if (records.length) {
    const sent = await rpcMutate(h.base, `health.upload?contract=${CONTRACT}`, { source: 'phone-one', stream: 'All', from: null, to: 'c1', records, deleted: [] }, as(ANA));
    assert.equal(sent.body.applied, true);
  }
  h.ask = (name, input, headers = as(ANA)) => rpcQuery(h.base, `health.${name}`, input, headers);
  h.days = async (from, to = from) => (await h.ask('heartDays', { from, to, limits: LIMITS })).body;
  return h;
}
/** @type {[string, object | undefined][]} */
const CALLS = [['heart', undefined], ['heartDays', { from: '2026-06-01', to: '2026-06-30', limits: LIMITS }], ['heartDay', { date: '2026-06-04' }]];
const LIFT = { id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }] };
const workout = (start, end, over) => ({ id: 'w1', d: '2026-06-04', name: 'Push day', start, end, entries: [LIFT], ...over });

test('only the owner’s own session reads the heart rate', async t => {
  const h = await startServer(t, [beats(at(4, 12), 10, 123), rec('RestingHeartRate', at(4, 7), null, { bpm: 57 })]);
  const token = async (scopes, uid) => {
    const made = await rpcMutate(h.base, 'tokens.create', { name: 'x', scopes }, { ...as(uid), 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return { Authorization: `Bearer ${made.body.token}` };
  };
  /** @type {[string, Record<string, string>, number][]} */
  const who = [
    ['nobody', {}, 401], ['another account', as(BEA), 403],
    ['a token without Health data', await token({ workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', nutrition: 'apply' }, ANA), 401],
    // One that holds it has calls of its own (tokenHealth.*).
    ['a token with Health data', await token({ health: 'view' }, ANA), 401],
    ['another account’s token', await token({ health: 'view' }, BEA), 401],
  ];
  for (const [name, headers, status] of who) {
    for (const [proc, input] of CALLS) {
      const r = await h.ask(proc, input, headers);
      assert.equal(r.status, status, `${name}: ${proc}`);
      assert.doesNotMatch(JSON.stringify(r.body), /example|123|57/);
    }
  }
  for (const [proc, input] of CALLS) assert.equal((await h.ask(proc, input)).status, 200, proc);
  assert.doesNotMatch(h.log, /123|com\.example/);
});

test('a workout counts once, as lifting, with the watch’s own session beside it; a gap counts as nothing', async t => {
  const h = await startServer(t, [
    beats(at(4, 9), 30, 115), rec('ExerciseSession', at(4, 9), at(4, 9, 20), { exerciseType: 79 }),
    beats(at(4, 17), 60, 135),
    // The watch began it earlier and ended it later, and calls the second half something else as well.
    rec('ExerciseSession', at(4, 16, 55), at(4, 18, 5), { exerciseType: 70 }),
    rec('ExerciseSession', at(4, 17, 30), at(4, 18), { exerciseType: 0 }),
    beats(at(4, 20), 5, 165), beats(at(4, 21), 100, 80),
  ], { workouts: [workout(at(4, 17), at(4, 17, 45))] });
  assert.deepEqual(await h.days('2026-06-01', '2026-06-30'), [{
    day: '2026-06-04', measured: 195, minutes: { lifting: [0, 60, 0], activity: [20, 0, 0], rest: [10, 0, 5] },
  }]);
  const day = (await h.ask('heartDay', { date: '2026-06-04' })).body;
  assert.deepEqual(day.marks.map(m => [m.part, m.name]), [['activity', 'walking'], ['lifting', 'Push day']]);
  assert.deepEqual([day.start, day.end, day.measured, day.lowest, day.highest, day.app], [at(4, 0), at(5, 0), 195, 80, 165, WATCH]);
  assert.equal(day.minutes.length, 195);
});

test('one app for each day, the one with the most days first, never two together', async t => {
  const band = { origin: BAND };
  const h = await startServer(t, [
    beats(at(4, 12), 10, 115), beats(at(5, 12), 10, 115),
    beats(at(4, 12), 20, 135, band), beats(at(4, 15), 5, 170, band), beats(at(6, 12), 7, 135, band),
    ...[4, 5, 6].map(d => rec('RestingHeartRate', at(d, 7), null, { bpm: 54 + d })), rec('RestingHeartRate', at(4, 8), null, { bpm: 90 }, band),
  ]);
  const got = await h.days('2026-06-04', '2026-06-06');
  // Both have two days: the one with more records goes first.
  const order = got.map(d => [d.day, d.measured]);
  assert.deepEqual(order.slice(1), [['2026-06-05', 10], ['2026-06-06', 7]]);
  assert.ok([10, 25].includes(order[0][1]), 'one of the two, not 35 or 30');
  const { resting, first } = (await h.ask('heart')).body;
  assert.deepEqual([resting, first], [59, '2026-06-04']);
});

test('midnight is that of where it was, also on a day that changes its zone', async t => {
  const east = { zoneOffset: 0 };
  const h = await startServer(t, [
    beats(at(4, 23, 50), 20, 115),
    // Flown to London on the 6th: it ends three hours sooner.
    beats(at(6, 8), 10, 115), beats(Date.UTC(2026, 5, 6, 23, 55), 10, 135, east),
    rec('SleepSession', at(5, 23), at(6, 7), { stages: [] }),
  ]);
  assert.deepEqual((await h.days('2026-06-04', '2026-06-07')).map(d => [d.day, d.measured, d.minutes.rest]), [
    ['2026-06-04', 10, [10, 0, 0]], ['2026-06-05', 10, [10, 0, 0]], ['2026-06-06', 15, [10, 5, 0]], ['2026-06-07', 5, [0, 5, 0]],
  ]);
  const day = (await h.ask('heartDay', { date: '2026-06-06' })).body;
  assert.deepEqual([day.start, day.end], [at(6, 0), Date.UTC(2026, 5, 7)]);
  assert.deepEqual(day.zones, [{ from: at(6, 8), offset: -10800 }, { from: Date.UTC(2026, 5, 6, 23, 55), offset: 0 }]);
  assert.deepEqual(day.marks.map(m => m.part), ['sleep']);
});

test('the graph of a day counts what the week counts, and a day begins at midnight though the clocks changed before the first reading', async t => {
  // 109.467 is 109 beats, and not 109.5 and then 110.
  const start = Date.UTC(2026, 2, 8, 15), samples = Array.from({ length: 15 }, (_, i) => [start + i * 4000, i < 7 ? 110 : 109]);
  const h = await startServer(t, [
    rec('HeartRate', start, samples.at(-1)[0], { samples }),
    rec('HeartRate', start + MIN, start + 3 * MIN, { samples: [[start + MIN, 112], [start + 2 * MIN, 112], [start + 3 * MIN, 112]] }),
  ]);
  const [week] = await h.days('2026-03-08');
  const day = (await h.ask('heartDay', { date: '2026-03-08' })).body;
  assert.deepEqual([week.minutes.rest, day.bpm], [[3, 0, 0], [109, 112, 112, 112]]);
  // Halifax went from -4 to -3 at two in the morning: a day of 23 hours.
  assert.deepEqual([day.start, day.end], [Date.UTC(2026, 2, 8, 4), Date.UTC(2026, 2, 9, 3)]);
  assert.deepEqual(day.zones, [{ from: day.start, offset: -14400 }, { from: start, offset: -10800 }]);
});

test('without readings there is nothing, not zeros; and what makes no sense is refused', async t => {
  const h = await startServer(t, []);
  assert.deepEqual((await h.ask('heart')).body, { resting: null, first: null, lastUpload: null });
  assert.deepEqual(await h.days('2026-06-01', '2026-06-30'), []);
  const day = (await h.ask('heartDay', { date: '2026-06-04' })).body;
  assert.deepEqual([day.app, day.measured, day.lowest, day.minutes, day.start, day.end], [null, 0, null, [], at(4, 0), at(5, 0)]);
  for (const bad of [{ limits: [130, 110, 160] }, { limits: [1, 2, 3] }, { from: '2026-07-01' }, { from: '2020-01-01' }, { from: '0001-01-01', to: '0001-01-02' }])
    assert.equal((await h.ask('heartDays', { from: '2026-06-01', to: '2026-06-30', limits: LIMITS, ...bad })).status, 400, JSON.stringify(bad));
});
