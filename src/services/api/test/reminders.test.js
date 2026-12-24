/* reminders.ts: the user's clock for a server that runs in UTC (#92), and the app's rules (tested in
   src/packages/core) read over the profile as the records hold it. Halifax (UTC-4, UTC-3 in summer)
   is the case that matters: there the UTC date is already tomorrow every evening, and the clock
   springs forward at 02:00 on 2027-03-14 and falls back at 02:00 on 2027-11-07. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isZone, minutesLate, nowIn, nudgeRoutineId, plannedRoutineId, zoneOf } from '../reminders.ts';

const HFX = 'America/Halifax';
const at = (iso, tz = HFX) => nowIn(tz, Date.parse(iso));
const routines = [{ id: 'push', name: 'Push' }, { id: 'pull', name: 'Pull' }];
// 2026-09-07 is a Monday. Push on Mon/Wed/Fri, nothing else.
const S = (over = {}) => ({ routines, week: { 1: 'push', 3: 'push', 5: 'push' }, dayPlan: {}, workouts: [], ...over });
const w = d => ({ id: 'w' + d, d, routineId: 'push' });

test('the wall clock is the zone\'s, not the server\'s: a Halifax evening is still today', () => {
  const n = at('2026-12-15T01:05:00Z');
  assert.deepEqual([n.date, n.hhmm], ['2026-12-14', '21:05']);
  assert.equal(at('2026-12-15T01:05:00Z', 'UTC').date, '2026-12-15');
  // east of Greenwich the other way round: the zone is already tomorrow
  assert.equal(at('2026-12-14T11:00:00Z', 'Pacific/Kiritimati').date, '2026-12-15');
  assert.equal(at('2026-12-15T04:05:00Z').hhmm, '00:05', 'midnight reads 00:xx, never 24:xx');
});

test('minutes since a reminder\'s time, counted between instants', () => {
  assert.equal(minutesLate('21:00', at('2026-12-15T01:05:00Z')), 5);
  assert.equal(minutesLate('21:10', at('2026-12-15T01:05:00Z')), -5);
  // 01:59 AST is followed by 03:00 ADT: a 02:30 reminder is due at 03:30 that night, as on the phone
  assert.equal(minutesLate('02:30', at('2027-03-14T06:00:00Z')), -30);
  assert.equal(minutesLate('02:30', at('2027-03-14T06:31:00Z')), 1);
  // a time the clock shows twice is the first of the two
  assert.equal(minutesLate('01:30', at('2027-11-07T05:30:00Z')), 60);
  for (const bad of ['9:00', '', undefined, '25:00']) assert.ok(Number.isNaN(minutesLate(bad, at('2026-12-15T01:05:00Z'))));
});

test('the profile\'s zone: S.tz first, then a reminder\'s, and only zones the runtime knows', () => {
  assert.equal(zoneOf({ tz: HFX, reminder: { tz: 'Europe/Lisbon' } }), HFX);
  assert.equal(zoneOf({ reminder: { tz: 'Europe/Lisbon' } }), 'Europe/Lisbon');
  assert.equal(zoneOf({ checkinReminder: { tz: 'Asia/Tokyo' } }), 'Asia/Tokyo');
  assert.equal(zoneOf({ tz: 'Not/AZone', reminder: { tz: HFX } }), HFX);
  assert.equal(zoneOf({ tz: null, reminder: { tz: null } }), null);
  assert.equal(zoneOf(null), null);
  assert.equal(isZone(''), false);
  assert.equal(isZone(42), false);
});

test('the day\'s routine and the nudge follow the app\'s rules', () => {
  assert.equal(plannedRoutineId(S(), '2026-09-07'), 'push');
  assert.equal(plannedRoutineId(S(), '2026-09-08'), null);
  const queue = { ids: ['push', 'pull'], since: 1000, startsOn: '2026-09-07' };
  assert.equal(plannedRoutineId(S({ queue, workouts: [{ d: '2026-09-07', start: 2000, routineIds: ['push'] }] }), '2026-09-08'), 'pull');
  const missed = S({ workouts: [w('2026-09-04')] });
  assert.deepEqual(['2026-09-07', '2026-09-08', '2026-09-11', '2026-09-14'].map(d => nudgeRoutineId(missed, d)), ['push', null, 'push', null]);
});

test('while the profile\'s own loop runs, its reminder is the loop\'s next routine, not the old weekday\'s (#606)', () => {
  const rotation = { id: 'l', sequence: ['pull', 'rest', 'push'], label: '' };
  const queue = { ids: ['pull'], since: 1000, startsOn: '2026-09-08', rotationId: 'l' };
  // Monday the loop has a day off, though Push was a Monday routine before it
  assert.deepEqual(['2026-09-07', '2026-09-08'].map(d => plannedRoutineId(S({ rotation, queue }), d)), [null, 'pull']);
  assert.equal(plannedRoutineId(S({ rotation, queue: null }), '2026-09-07'), 'push');
});

test('a null record or a list of another shape is read past, not a throw that silences the reminder', () => {
  const queue = { ids: ['push', 'pull'], since: 1000, startsOn: '2026-09-07' };
  const holes = S({ queue, routines: [null, ...routines], workouts: [null, { d: '2026-09-07', start: 2000, routineIds: ['push'] }] });
  assert.equal(plannedRoutineId(holes, '2026-09-08'), 'pull');
  assert.equal(nudgeRoutineId(S({ workouts: [null, w('2026-09-04')] }), '2026-09-07'), 'push');
  for (const odd of [{}, { workouts: 'x', routines: null, week: { 1: 'push' } }]) {
    assert.equal(plannedRoutineId(odd, '2026-09-07'), null);
    assert.equal(nudgeRoutineId(odd, '2026-09-07'), null);
  }
});

test('a queue without startsOn starts on the day it was applied where the user is, UTC when unknown', () => {
  // 02:00Z on the 9th is still the evening of the 8th in New York
  const queue = { ids: ['push'], since: Date.UTC(2026, 8, 9, 2), label: 'W1' };
  const on = (tz, day) => plannedRoutineId(S({ week: {}, queue, ...(tz ? { reminder: { tz } } : {}) }), day);
  assert.equal(on('America/New_York', '2026-09-08'), 'push');
  assert.equal(on('UTC', '2026-09-08'), null);
  assert.equal(on('UTC', '2026-09-09'), 'push');
  assert.equal(on(null, '2026-09-08'), null);
  assert.equal(on('Mars/Olympus', '2026-09-08'), null);
});
