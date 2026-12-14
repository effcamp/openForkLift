/* The workout-day reminder, through the real reminder tick (server.ts in a child,
   REMINDER_TICK_MS shortened): the catch-up window, the days that owe nothing, and a profile that
   changes. The tick reads the owner's profile as the records hold it (records.js cachedProfile),
   so each test writes the profile as a device would (helpers.mjs putProfile). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, readServerDb, writeServerUser, putProfile, recordsReady } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');

// Same construction as server.ts makeSession(): payload `uid:exp:sv`, HMAC-SHA256 over SECRET.
function mintSession(uid) {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return tokenFor(payload);
}
const cookie = { Cookie: `gymsid=${mintSession('u_test_1')}` };

const USERS = [{ id: 'u_test_1', name: 'One', created: new Date().toISOString(), admin: true, owner: true }];

async function startServer(t, subs = []) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-reminder-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: USERS, creds: [], subs })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', REMINDER_TICK_MS: '300' }
  });
  const h = { api: '', dataDir, child, log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  // The boot line carries the port the listener bound, so it is both the address and the
  // readiness signal — see boundPort in helpers.mjs for why the test does not pick one.
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  await recordsReady(h.api, cookie);
  h.write = S => putProfile(h.api, cookie, typeof S === 'string' ? JSON.parse(S) : S);
  return h;
}

/* The catch-up window. The tick used to want the exact minute — an API restart or a stalled
   tick across those 60 s lost the whole day's reminder. A reminder is now owed for 15 minutes
   after its time, once per local date, and not later than that. */
const hhmmMinusMinutes = m => {
  const d = new Date(Date.now() - m * 60000);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', hour12: false, hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  const g = type => parts.find(p => p.type === type)?.value;
  return { hhmm: `${g('hour')}:${g('minute')}`, sameDay: d.getUTCDate() === new Date().getUTCDate() };
};
const goodState = (time, over = {}) => JSON.stringify({
  reminder: { on: true, time, tz: 'UTC' },
  routines: [{ id: 'r1', name: 'Full body', emoji: '💪', ex: [] }],
  week: { 0: 'r1', 1: 'r1', 2: 'r1', 3: 'r1', 4: 'r1', 5: 'r1', 6: 'r1' },
  workouts: [], ...over
});
const sub = { userId: 'u_test_1', endpoint: 'https://localhost/x', keys: { p256dh: 'p', auth: 'a' }, created: new Date().toISOString() };
const firings = log => (log.match(/reminder firing u_test_1 r1/g) || []).length;
const wait = ms => new Promise(r => setTimeout(r, ms));

test('a reminder whose minute passed 3 minutes ago still fires — once', async t => {
  const late = hhmmMinusMinutes(3);
  if (!late.sameDay) { t.skip('just after midnight UTC — a same-day window cannot be set up'); return; }
  const h = await startServer(t, [sub]);
  await h.write(goodState(late.hhmm));
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !firings(h.log)) await wait(300);
  assert.equal(firings(h.log), 1, h.log);
  // several more ticks: the date-level dedupe holds inside the window
  await wait(1500);
  assert.equal(firings(h.log), 1, 'fired again inside the window');
  const db = (await readServerDb(h.dataDir));
  assert.ok(db.users.find(u => u.id === 'u_test_1').lastReminder, 'the day is recorded');
});

test('a reminder 20 minutes past is not delivered late, and a day already trained is skipped', async t => {
  const stale = hhmmMinusMinutes(20);
  const late = hhmmMinusMinutes(2);
  if (!stale.sameDay || !late.sameDay) { t.skip('just after midnight UTC — a same-day window cannot be set up'); return; }
  const h = await startServer(t, [sub]);
  await h.write(goodState(stale.hhmm));
  await wait(1500);   // several ticks
  assert.equal(firings(h.log), 0, `20 minutes late must stay silent:\n${h.log}`);
  // inside the window but today's workout is already logged
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await h.write(goodState(late.hhmm, { workouts: [{ id: 'w1', d: today }] }));
  await wait(1500);
  assert.equal(firings(h.log), 0, `a trained day must stay silent:\n${h.log}`);
  // inside the window, nothing logged, but today carries a day note (#261): excused, silent
  await h.write(goodState(late.hhmm, { dayNotes: { [today]: { tag: 'sick', _ts: 1 } } }));
  await wait(1500);
  assert.equal(firings(h.log), 0, `a day noted as sick must stay silent:\n${h.log}`);
});

// The tick keeps a few bytes per user and reads the profile only while a window is open and
// something could still be sent. "Nothing owed today" is remembered for the profile as it is, so
// a change to it (here: a rest day turned into a training day) has to be read again.
test('a day that owed nothing is asked again once the profile changes', async t => {
  const late = hhmmMinusMinutes(2);
  if (!late.sameDay) { t.skip('just after midnight UTC — a same-day window cannot be set up'); return; }
  const h = await startServer(t, [sub]);
  await h.write(goodState(late.hhmm, { week: {} }));
  await wait(1500);
  assert.equal(firings(h.log), 0, `a rest day stays silent:\n${h.log}`);
  await h.write(goodState(late.hhmm));
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && !firings(h.log)) await wait(300);
  assert.equal(firings(h.log), 1, h.log);
});

test('a disabled profile gets no reminder', async t => {
  const late = hhmmMinusMinutes(2);
  if (!late.sameDay) { t.skip('just after midnight UTC — a same-day window cannot be set up'); return; }
  const h = await startServer(t, [sub]);
  const db = (await readServerDb(h.dataDir));
  assert.equal(db.users[0].id, 'u_test_1');
  h.child.kill('SIGKILL');
  db.users[0].disabled = true;
  await writeServerUser(h.dataDir, db.users[0]);
  // The profile from before records, imported on this start.
  fs.writeFileSync(path.join(h.dataDir, 'state-u_test_1.json'), goodState(late.hhmm));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: h.dataDir, ORIGIN: 'http://localhost:8080', REMINDER_TICK_MS: '300' }
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  t.after(() => child.kill('SIGKILL'));
  await boundPort(child, () => log);
  await wait(1500);
  assert.equal(firings(log), 0, log);
});
