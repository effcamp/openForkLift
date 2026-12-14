/* zone.js: the user's clock for a server that runs in UTC (#92). Halifax (UTC-4, UTC-3 in summer)
   is the case that matters: there the UTC date is already tomorrow every evening, and the clock
   springs forward at 02:00 on 2027-03-14 and falls back at 02:00 on 2027-11-07. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instantAt, isZone, wallClock, zoneOf } from '../zone.js';

const HFX = 'America/Halifax';
const iso = ms => new Date(ms).toISOString();

test('the wall clock is the zone\'s, not the server\'s: a Halifax evening is still today', () => {
  assert.deepEqual(wallClock(Date.parse('2026-12-15T01:05:00Z'), HFX), { date: '2026-12-14', hhmm: '21:05', weekday: 1 });
  assert.deepEqual(wallClock(Date.parse('2026-12-15T01:05:00Z'), 'UTC'), { date: '2026-12-15', hhmm: '01:05', weekday: 2 });
  // east of Greenwich the other way round: the zone is already tomorrow
  assert.equal(wallClock(Date.parse('2026-12-14T11:00:00Z'), 'Pacific/Kiritimati').date, '2026-12-15');
});

test('midnight reads 00:xx, never 24:xx', () => {
  assert.equal(wallClock(Date.parse('2026-12-15T04:05:00Z'), HFX).hhmm, '00:05');
});

test('an ordinary time is the one instant the clock shows it', () => {
  assert.equal(iso(instantAt('2026-12-14', '21:00', HFX)), '2026-12-15T01:00:00.000Z');
  assert.equal(iso(instantAt('2026-07-01', '08:00', HFX)), '2026-07-01T11:00:00.000Z');
  assert.equal(iso(instantAt('2026-07-01', '08:00', 'Asia/Kolkata')), '2026-07-01T02:30:00.000Z');
});

test('spring forward: a time the clock skips comes an hour late, as on the phone', () => {
  // 01:59 AST is followed by 03:00 ADT: 02:30 does not exist that night
  assert.equal(iso(instantAt('2027-03-14', '02:30', HFX)), '2027-03-14T06:30:00.000Z');
  assert.equal(wallClock(instantAt('2027-03-14', '02:30', HFX), HFX).hhmm, '03:30');
  assert.equal(iso(instantAt('2027-03-14', '01:30', HFX)), '2027-03-14T05:30:00.000Z');
  assert.equal(iso(instantAt('2027-03-14', '03:00', HFX)), '2027-03-14T06:00:00.000Z');
});

test('fall back: a time the clock shows twice is the first of the two', () => {
  assert.equal(iso(instantAt('2027-11-07', '01:30', HFX)), '2027-11-07T04:30:00.000Z');
  assert.equal(iso(instantAt('2027-11-07', '02:30', HFX)), '2027-11-07T06:30:00.000Z');
});

test('a half-hour clock change (Lord Howe) and a zone without one', () => {
  // Lord Howe springs from 02:00 to 02:30 on 2026-10-04
  assert.equal(wallClock(instantAt('2026-10-04', '02:15', 'Australia/Lord_Howe'), 'Australia/Lord_Howe').hhmm, '02:45');
  assert.equal(iso(instantAt('2026-03-08', '02:30', 'UTC')), '2026-03-08T02:30:00.000Z');
});

test('a date or time that does not parse is NaN', () => {
  assert.ok(Number.isNaN(instantAt('2026-12-14', '9:00', HFX)));
  assert.ok(Number.isNaN(instantAt('14/12/2026', '09:00', HFX)));
  assert.ok(Number.isNaN(instantAt('2026-12-14', undefined, HFX)));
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
