/* system.config: the flags the login screen and the pre-login boot need (signup_open for the
   sign-up form) are public; the rest is for a session. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, rpcQuery } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const UID = 'u_cfg_1';

const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return tokenFor(payload);
};

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-config-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: UID, name: 'C', created: new Date().toISOString() }], creds: [], subs: []
  })));
  // MEDIA_UPLOADS=0: the answers below are compared whole, and they are about the login flags. The public media block has its own tests in server-media.test.js.
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', MEDIA_UPLOADS: '0', ...env }
  });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const port = await boundPort(child, () => log);
  return { api: `http://127.0.0.1:${port}`, dataDir };
}

test('system.config: the login flags are public, the session-only keys need a session', async t => {
  const h = await startServer(t);
  const config = headers => rpcQuery(h.api, 'system.config', undefined, headers).then(r => r.body);

  // Nobody signed in — what the login screen and boot() actually read, and nothing else.
  assert.deepEqual(await config(), { signup_open: false, signed_in: false });

  // A session cookie, and the paired mobile app's header, get the session-only keys.
  assert.deepEqual(await config({ Cookie: `gymsid=${mint(UID)}` }), { signup_open: false, signed_in: true, api_tokens: true });
  assert.equal((await config({ Authorization: `Bearer ${mint(UID)}` })).signed_in, true);

  // A signature that does not verify is a stranger, not a session.
  const forged = await config({ Cookie: 'gymsid=u_cfg_1:99999999999999:0.notarealmac' });
  assert.deepEqual(forged, { signup_open: false, signed_in: false });
});

/* The console of every guest start showed auth.me's 401: the session cookie is HttpOnly, so
   the app had to ask to learn that nobody is signed in. `signed_in` is that answer, on the route
   the app reads first anyway. It has to say exactly what auth.me would: a `false` beside a
   session that auth.me accepts would leave a signed-in browser on the sign-in screen. And
   auth.me keeps its 401: a paired phone reads the status. */
test('system.config: signed_in says what auth.me would answer, and auth.me keeps its 401', async t => {
  const h = await startServer(t);
  const both = async headers => {
    const cfg = await rpcQuery(h.api, 'system.config', undefined, headers).then(r => r.body);
    const me = await rpcQuery(h.api, 'auth.me', undefined, headers);
    return { signedIn: cfg.signed_in, me: me.status, body: me.body };
  };
  const expired = (() => {   // a correctly signed cookie whose time is up
    const payload = `${UID}:${Date.now() - 1000}:0`;
    return tokenFor(payload);
  })();
  const cases = [
    ['nobody', undefined, false],
    ['a cookie', { Cookie: `gymsid=${mint(UID)}` }, true],
    ['a paired phone', { Authorization: `Bearer ${mint(UID)}` }, true],
    ['a forged cookie', { Cookie: 'gymsid=u_cfg_1:99999999999999:0.notarealmac' }, false],
    ['an expired cookie', { Cookie: `gymsid=${expired}` }, false],
    ['a profile that does not exist', { Cookie: `gymsid=${mint('u_nobody')}` }, false]
  ];
  for (const [who, headers, yes] of cases) {
    const r = await both(headers);
    assert.equal(r.signedIn, yes, `${who}: signed_in`);
    assert.equal(r.me, yes ? 200 : 401, `${who}: auth.me's status`);
    if (yes) assert.equal(r.body.user.id, UID); else assert.deepEqual(r.body, { error: 'not signed in' });
  }
});
