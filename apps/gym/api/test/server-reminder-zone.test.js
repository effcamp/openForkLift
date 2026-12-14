/* The workout-day reminder on the user's clock, through the real tick with the server's clock
   driven by the test (fake-clock.mjs) (#92). The server runs in UTC; the user is in Halifax, where
   the UTC date is already tomorrow every evening and the clock springs forward at 02:00 on
   2027-03-14. The profile is written first, on the real clock (the session cookie is checked
   against it), and only then is the clock moved. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, putProfile, recordsReady } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const cookie = { Cookie: `gymsid=${tokenFor(`u_test_1:${Date.now() + 86400000}:0`)}` };
const USERS = [{ id: 'u_test_1', name: 'One', created: new Date().toISOString(), admin: true, owner: true }];
const sub = { userId: 'u_test_1', endpoint: 'https://localhost/x', keys: { p256dh: 'p', auth: 'a' }, created: new Date().toISOString() };
const firings = log => (log.match(/reminder firing u_test_1 r1/g) || []).length;
const wait = ms => new Promise(r => setTimeout(r, ms));

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-reminder-zone-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: USERS, creds: [], subs: [sub] })));
  const child = spawn(process.execPath, ['--import', './test/fake-clock.mjs', 'server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, TZ: 'UTC', PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', REMINDER_TICK_MS: '100' }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  await recordsReady(api, cookie);
  h.write = S => putProfile(api, cookie, S);
  // Moves the server's Date.now() to `at` and waits for a few ticks at that time.
  h.at = async at => {
    await new Promise(r => { child.once('message', r); child.send({ now: Date.parse(at) }); });
    await wait(600);
  };
  return h;
}

const profile = (reminder, over = {}) => ({
  tz: 'America/Halifax',
  reminder: { on: true, ...reminder },
  routines: [{ id: 'r1', name: 'Full body', emoji: '💪', ex: [] }],
  week: { 0: 'r1', 1: 'r1', 2: 'r1', 3: 'r1', 4: 'r1', 5: 'r1', 6: 'r1' },
  workouts: [], ...over,
});

test('an evening reminder fires on the profile\'s clock, though the reminder has no zone of its own', async t => {
  const h = await startServer(t);
  // 21:00 in Halifax is 01:00 UTC the next day: on the server's own clock it was never due.
  await h.write(profile({ time: '21:00', tz: null }));
  await h.at('2026-12-15T00:58:00Z');   // 20:58 in Halifax
  assert.equal(firings(h.log), 0, h.log);
  await h.at('2026-12-15T01:03:00Z');   // 21:03
  assert.equal(firings(h.log), 1, h.log);
});

test('an evening reminder reads today as Halifax\'s day: a workout logged today keeps it silent', async t => {
  const h = await startServer(t);
  await h.write(profile({ time: '21:00', tz: 'America/Halifax' }, { workouts: [{ id: 'w1', d: '2026-12-14' }] }));
  await h.at('2026-12-15T01:03:00Z');   // 21:03 on the 14th in Halifax, the 15th in UTC
  assert.equal(firings(h.log), 0, h.log);
});

test('spring forward: a 02:30 reminder comes at 03:30, the night the clock skips 02:00 to 03:00', async t => {
  const h = await startServer(t);
  await h.write(profile({ time: '02:30', tz: 'America/Halifax' }));
  await h.at('2027-03-14T06:00:30Z');   // 03:00 ADT, the first minute after the gap
  assert.equal(firings(h.log), 0, h.log);
  await h.at('2027-03-14T06:31:00Z');   // 03:31 ADT: comparing clock faces found it 61 minutes late
  assert.equal(firings(h.log), 1, h.log);
});
