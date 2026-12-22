/* The calls the Release workflow makes to the images it built (scripts/release-profile.mjs), against this
   code: one that no longer fits is red here, on the pull request, and not first at the release. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { checkProfile, fillProfile } from '../../../../scripts/release-profile.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('an empty server takes the release check\'s profile and gives it back', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-profile-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', ADMIN_SOCKET_DIR: path.join(dataDir, 'sock'), NUTRITION_SEED_ON_START: '1' },
  });
  let log = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', d => { log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const left = await fillProfile(base);
  // At a release, checkProfile gets this from the last release's fillProfile. Something new in it is not
  // there yet: checkProfile has to do without it until the release after.
  assert.deepEqual(Object.keys(left).sort(), ['day', 'meal', 'name', 'token', 'workout']);
  await checkProfile(base, left);
});
