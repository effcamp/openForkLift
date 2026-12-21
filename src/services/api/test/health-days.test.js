/* The daily rules (health-days.ts) on their own: nights, naps, one app a day, the same workout twice,
   and what nobody measured. All data is made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEALTH_TYPES } from '@forklift/db';
import { apart, buildDays, measured, offsetZone, preferring, sleepByDay, sleepsByDay } from '../health-days.ts';
import { createHealthData, spanOf, typesFor } from '../health-data.ts';

const HOUR = 3600000;
const at = (d, h, m = 0) => Date.UTC(2026, 5, d, h, m);
const n = d => Date.UTC(2026, 5, d) / (24 * HOUR);
let id = 0;
const session = (start, end, over = {}) => ({ id: `s${++id}`, origin: 'watch', start, end, zone: 0, endZone: 0, data: {}, ...over });
const stage = (start, end, stage) => ({ start, end, stage });
const found = over => ({ first: n(3), last: n(5), uploaded: null, started: null, steps: [], sums: [], readings: [], heart: [], nights: [], skin: [], sleep: [], workouts: [], apps: new Map(), ...over });

test('a night is of the day you wake up, in the zone you wake up in', () => {
  // 23:30 to 07:00 in Halifax (-3), after a flight an hour east.
  const s = session(at(4, 2, 30), at(4, 9), { zone: -10800, endZone: -7200 });
  const day = sleepByDay([s]).get(n(4));
  assert.equal(day.sleepStart, '2026-06-03T23:30:00-03:00');
  assert.equal(day.sleepEnd, '2026-06-04T07:00:00-02:00');
  assert.equal(day.asleepMinutes, 390, 'no stages: all of it');
  assert.equal(day.awakeMinutes, undefined);
  assert.equal(day.deepMinutes, undefined);
});

test('a broken night is one night, also when its first part ends before midnight', () => {
  const day = sleepByDay([
    session(at(3, 21, 30), at(3, 23, 30)),
    session(at(4, 0, 30), at(4, 5)),
    session(at(4, 6, 30), at(4, 8)),
  ]);
  assert.deepEqual([...day.keys()], [n(4)]);
  assert.deepEqual(day.get(n(4)), { sleepStart: '2026-06-03T21:30:00+00:00', sleepEnd: '2026-06-04T08:00:00+00:00', asleepMinutes: 480, inBedMinutes: 480, sleepParts: 3 });
});

test('a nap is not the night, not even on a day without one', () => {
  const both = sleepByDay([session(at(4, 0), at(4, 7)), session(at(4, 13), at(4, 14))]).get(n(4));
  assert.equal(both.asleepMinutes, 420);
  assert.equal(both.napMinutes, 60);
  assert.equal(both.sleepEnd, '2026-06-04T07:00:00+00:00');
  assert.deepEqual(sleepByDay([session(at(4, 16), at(4, 17))]).get(n(4)), { napMinutes: 60 });
  // Ends in the afternoon, or shorter than three hours: a nap, kept apart.
  assert.deepEqual(sleepByDay([session(at(4, 9), at(4, 16))]).get(n(4)), { napMinutes: 420 });
  assert.deepEqual(sleepByDay([session(at(4, 5), at(4, 7, 59))]).get(n(4)), { napMinutes: 179 });
});

test('the parts of a night are joined before it is asked whether it is a nap', () => {
  // Two hours, awake from 03:30 to 06:00, two hours more: each is short, together they are the night.
  const day = sleepByDay([session(at(4, 1, 30), at(4, 3, 30)), session(at(4, 6), at(4, 8))]).get(n(4));
  assert.deepEqual([day.asleepMinutes, day.sleepParts, day.napMinutes, day.sleepEnd], [240, 2, undefined, '2026-06-04T08:00:00+00:00']);
});

test('stages: awake is not sleep, and an app without deep sleep does not say 0', () => {
  const full = sleepByDay([session(at(4, 0), at(4, 8), { data: { stages: [
    stage(at(4, 0), at(4, 1), 1), stage(at(4, 1), at(4, 5), 4), stage(at(4, 5), at(4, 6), 5), stage(at(4, 6), at(4, 7), 6), stage(at(4, 7), at(4, 8), 7), { start: 'x' }, null,
  ] } })]).get(n(4));
  assert.deepEqual([full.asleepMinutes, full.awakeMinutes, full.lightMinutes, full.deepMinutes, full.remMinutes, full.inBedMinutes], [360, 120, 240, 60, 60, 480]);
  const plain = sleepByDay([session(at(4, 0), at(4, 8), { data: { stages: [stage(at(4, 0), at(4, 7), 2), stage(at(4, 7), at(4, 8), 1)] } })]).get(n(4));
  assert.deepEqual([plain.asleepMinutes, plain.awakeMinutes], [420, 60]);
  assert.ok(!('deepMinutes' in plain) && !('lightMinutes' in plain));
});

test('two copies of one night, or of one workout, count once', () => {
  const day = sleepByDay([session(at(4, 0), at(4, 8)), session(at(4, 0, 10), at(4, 7, 50))]).get(n(4));
  assert.equal(day.asleepMinutes, 480);
  assert.equal(apart([{ start: 0, end: 60 }, { start: 50, end: 100 }]).length, 2, 'a little overlap is two');
});

test('a day without anything has only its date, and one app is read a day', () => {
  const sum = (origin, d, value, metric = 'activeKcal', type = 'ActiveCaloriesBurned') => ({ metric, type, origin, day: n(d), value, minutes: 60 });
  const { days, sources } = buildDays(found({
    uploaded: n(5),
    apps: new Map([['ActiveCaloriesBurned', ['watch', 'phone']]]),
    sums: [sum('phone', 3, 90), sum('watch', 3, 100.4), sum('phone', 4, 80), sum('watch', 5, 300)],
    steps: [{ day: '2026-06-03', steps: 7000 }],
  }));
  assert.deepEqual(days, [
    { day: '2026-06-03', steps: 7000, activeKcal: 100 },
    { day: '2026-06-04', activeKcal: 80, apps: { activeKcal: 'phone' } },
    { day: '2026-06-05', partial: true, activeKcal: 300 },
  ]);
  assert.deepEqual(sources, { steps: 'healthconnect.aggregate', activeKcal: 'watch' });
});

test('a food’s energy and protein are from the same app', () => {
  const food = (origin, metric, value) => ({ metric, type: 'Nutrition', origin, day: n(3), value, minutes: 0 });
  const { days } = buildDays(found({ last: n(3), apps: new Map([['Nutrition', ['a', 'b']]]), sums: [food('a', 'foodKcal', 500), food('b', 'foodKcal', 900), food('b', 'foodProteinGrams', 50)] }));
  assert.deepEqual(days, [{ day: '2026-06-03', foodKcal: 500 }]);
});

test('an app that has the night goes before the first choice that only has a nap', () => {
  const { days } = buildDays(found({ apps: new Map([['SleepSession', ['watch', 'phone']]]), sleep: [session(at(4, 16), at(4, 17)), session(at(4, 0), at(4, 7), { origin: 'phone' })] }));
  assert.equal(days[1].asleepMinutes, 420);
});

test('workouts: one for the same hour in two apps, the first choice’s', () => {
  const { days } = buildDays(found({
    apps: new Map([['ExerciseSession', ['watch', 'io.github.effcamp.forklift']]]),
    workouts: [
      session(at(3, 17, 2), at(3, 18), { origin: 'io.github.effcamp.forklift', data: { exerciseType: 81, title: 'Push' } }),
      session(at(3, 17), at(3, 18), { data: { exerciseType: 70 } }),
      session(at(3, 7), at(3, 7, 30), { origin: 'io.github.effcamp.forklift', data: { exerciseType: 999, title: 'Walk' } }),
    ],
  }));
  assert.equal(days[0].workoutMinutes, 90);
  assert.deepEqual(days[0].workouts.map(w => [w.kind, w.title, w.app]), [['exercise type 999', 'Walk', 'io.github.effcamp.forklift'], ['strength training', undefined, 'watch']]);
});

test('an export under way waits its turn also when everybody else is refused', async () => {
  const open = [];
  let pages = 0;
  const row = i => ({ id: `r${i}`, type: 'Weight', origin: 'scale', start: at(3, 1), end: null, zone: 0, modified: at(3, 1), data: {} });
  const db = /** @type {any} */ ({ $client: { begin: () => new Promise(done => open.push(() => done({ rows: [row(++pages)], more: pages < 2 }))) } });
  const data = createHealthData(db);
  const who = { user: 'u1', zone: 'UTC', scopes: { health: 'view' } };
  const lines = data.exportLines(who, { types: ['Weight'], from: 0, to: at(5, 0) });
  const first = lines.next();
  open.shift()();
  assert.match((await first).value, /"r1"/);
  const ask = () => data.records(who, { type: 'Weight', from: '2026-06-01', limit: 1 });
  const others = Array.from({ length: 22 }, ask);
  await assert.rejects(ask(), { code: 'busy' });
  const second = lines.next();
  for (let i = 0; i < 40; i++) { open.splice(0).forEach(done => done()); await new Promise(r => setImmediate(r)); }
  assert.match((await second).value, /"id"/);
  await Promise.all(others);
});

test('the parts of a night are listed with the day it ends on, a nap after lunch is apart', () => {
  const parts = [session(at(3, 22), at(3, 23, 30)), session(at(4, 0, 30), at(4, 7))];
  const days = sleepsByDay(parts);
  assert.deepEqual([...days.keys()], [n(4)]);
  assert.deepEqual(days.get(n(4)).flat().map(s => s.start), parts.map(s => s.start));
  const late = sleepByDay([session(at(4, 4), at(4, 12)), session(at(4, 14, 30), at(4, 15, 30))]).get(n(4));
  assert.deepEqual([late.asleepMinutes, late.napMinutes], [480, 60]);
});

test('the first and the current day are marked as not whole', () => {
  const { days } = buildDays(found({ started: n(3), uploaded: n(5) }));
  assert.deepEqual(days.map(d => d.partial), [true, undefined, true]);
});

test('night heart rate is the mean from 01:00 to 05:00 of the app the day is from', () => {
  const heart = origin => ({ origin, day: n(4), average: 70.04, min: 45, max: 150, count: 900 });
  const hour = (origin, total, count) => ({ origin, day: n(4), total, count });
  const { days } = buildDays(found({
    apps: new Map([['HeartRate', ['watch', 'old']]]),
    heart: [heart('old'), heart('watch')], nights: [hour('watch', 500, 10), hour('watch', 1100, 20), hour('old', 990, 10)],
  }));
  assert.equal(days[1].nightHeartRateBpm, 53.3);
  assert.ok(!('nightHeartRateBpm' in buildDays(found({ heart: [heart('watch')] })).days[1]), 'no reading then: not said');
});

test('older days from another app stay, and are named', () => {
  const beat = (origin, d) => ({ origin, day: n(d), average: 60, min: 50, max: 90, count: 10 });
  const { days, sources } = buildDays(found({ apps: new Map([['HeartRate', ['watch', 'import']]]), heart: [beat('import', 3), beat('import', 4), beat('watch', 4), beat('watch', 5)] }));
  assert.deepEqual(days.map(d => d.apps?.heartRateAverageBpm), ['import', undefined, undefined]);
  assert.equal(sources.heartRateAverageBpm, 'watch');
});

test('the app asked for goes first, and ForkLift’s own estimates are no measurement', () => {
  assert.deepEqual(preferring(['a', 'b', 'c'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(preferring(['a'], undefined), ['a']);
  const F = 'io.github.effcamp.forklift';
  const rows = [{ type: 'ActiveCaloriesBurned', origin: F }, { type: 'Nutrition', origin: F }, { type: 'ActiveCaloriesBurned', origin: 'watch' }];
  assert.deepEqual(measured(rows).map(r => r.type + r.origin), ['Nutrition' + F, 'ActiveCaloriesBurnedwatch']);
  assert.equal(measured(rows, F).length, 3);
});

test('ranges: a day is whole, a time is in the profile’s zone, and nonsense is refused', () => {
  const H = 'America/Halifax';
  assert.deepEqual(spanOf('2026-06-03', '2026-06-03', H), { from: at(3, 3), to: at(4, 3) });
  assert.deepEqual(spanOf('2026-06-03T22:00', '2026-06-04T07:00Z', H), { from: at(4, 1), to: at(4, 7) });
  for (const [from, to] of [['yesterday', undefined], ['2026-02-30', undefined], ['2026-06-04', '2026-06-03'], ['2026-06-03T25:00', undefined], ['0001-01-01', undefined], ['2026-06-01', '9999-12-31']])
    assert.throws(() => spanOf(from, to, H), { status: 400 });
  assert.equal(offsetZone(-12600), '-03:30');
});

test('every type the phone sends has an entry, and cycle tracking is never part of health', () => {
  const java = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/android/app/src/main/java/io/github/effcamp/forklift/HealthExport.java'), 'utf8');
  const sent = [...java.matchAll(/\btype\((\w+)Record\.class\)|new Type\((\w+)Record\.class/g)].map(m => m[1] ?? m[2]);
  assert.deepEqual([...sent, 'StepsDaily'].sort(), Object.keys(HEALTH_TYPES).sort());
  const cycle = ['BasalBodyTemperature', 'CervicalMucus', 'IntermenstrualBleeding', 'MenstruationFlow', 'MenstruationPeriod', 'OvulationTest', 'SexualActivity'];
  assert.deepEqual(typesFor({ cycle: 'view' }).sort(), cycle);
  assert.deepEqual(typesFor({ health: 'view' }).filter(t => cycle.includes(t)), []);
  assert.equal(typesFor({ health: 'view', cycle: 'view' }).length, sent.length + 1);
  assert.deepEqual(typesFor({ workouts: 'apply', bodyweight: 'apply' }), []);
});

test('two reads at once, some wait, more are refused, and one nobody waits for is not made', async () => {
  let made = 0;
  const open = [];
  const db = /** @type {any} */ ({ $client: { begin: () => { made++; return new Promise(done => open.push(() => done({ rows: [], more: false }))); } } });
  const data = createHealthData(db);
  const ask = (over = {}) => data.records({ user: 'u1', zone: 'UTC', scopes: { health: 'view' }, ...over }, { type: 'Weight', from: '2026-06-01', limit: 1 });
  const reads = [ask(), ask(), ask({ gone: () => true }), ...Array.from({ length: 19 }, () => ask())];
  // The one that left makes room for one more, and then it is full.
  const left = assert.rejects(reads[2], { code: 'gone' });
  reads.push(ask());
  await left;
  await assert.rejects(ask(), { status: 503, code: 'busy' });
  assert.equal(made, 2);
  for (let i = 0; i < 20; i++) { open.splice(0).forEach(done => done()); await new Promise(r => setImmediate(r)); }
  assert.equal((await Promise.all(reads.filter((_, i) => i !== 2))).length, 22);
  assert.equal(made, 22);
});
