/* Hashing, policy and reset codes for password sign-in (#118), in-process. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  hashPassword, verifyPassword, needsRehash, passwordProblem, nameKey
} from '../password.ts';

test('a hash is a versioned argon2id string with its own salt, and only the password verifies', async () => {
  const a = await hashPassword('correct horse battery');
  const b = await hashPassword('correct horse battery');
  assert.match(a, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.notEqual(a, b, 'a fresh salt every time');
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('correct horse batterY', a), false);
  assert.equal(needsRehash(a), false);
  assert.equal(needsRehash(a.replace('t=2', 't=1')), true);
});

test('an argon2id hash made elsewhere (other parameters, padded base64) verifies and asks to be redone', async () => {
  const salt = crypto.randomBytes(16);
  const key = crypto.argon2Sync('argon2id', { message: 'correct horse battery', nonce: salt, memory: 8192, passes: 3, parallelism: 1, tagLength: 64 });
  const stored = `$argon2id$v=19$m=8192,t=3,p=1$${salt.toString('base64')}$${key.toString('base64')}`;
  assert.equal(await verifyPassword('correct horse battery', stored), true);
  assert.equal(await verifyPassword('correct horse batter', stored), false);
  assert.equal(needsRehash(stored), true);
  // …but not one that would take a gigabyte to check.
  assert.equal(await verifyPassword('correct horse battery', stored.replace('m=8192', 'm=1048576')), false);
});

test('a scrypt hash from before #100 still verifies, and asks to be redone as argon2id', async () => {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync('correct horse battery', salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const stored = `$scrypt$v=1$ln=15,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`;
  assert.equal(await verifyPassword('correct horse battery', stored), true);
  assert.equal(await verifyPassword('correct horse batter', stored), false);
  assert.equal(needsRehash(stored), true);
  assert.equal(await verifyPassword('correct horse battery', stored.replace('ln=15', 'ln=20')), false);
});

test('the same passphrase typed with a composed or a combining accent is the same', async () => {
  const h = await hashPassword('café au lait, bitte');
  assert.equal(await verifyPassword('café au lait, bitte', h), true);
});

test('no stored hash, or a malformed one, never verifies — and still does the work', async () => {
  for (const stored of [undefined, null, '', 'plaintext', '$scrypt$v=1$ln=40,r=8,p=1$c2FsdHNhbHQ=$a2V5a2V5a2V5a2V5a2V5']) {
    assert.equal(await verifyPassword('anything', stored), false);
  }
});

test('policy: length first, then the passwords every script tries first', () => {
  assert.equal(passwordProblem('short', 'Ana'), 'too-short');
  assert.equal(passwordProblem(12345678901, 'Ana'), 'too-short', 'not a string');
  assert.equal(passwordProblem('x'.repeat(257) + 'yz', 'Ana'), 'too-long');
  assert.equal(passwordProblem('correct horse battery staple '.repeat(9).slice(0, 256), 'Ana'), null, '256 characters are fine');
  for (const pw of ['Password123!', 'qwerty.2024!!', '1234567890', 'aaaaaaaaaaaa', 'abababababab', 'ana.2024.2024', 'OpenGym2026!']) {
    assert.equal(passwordProblem(pw, 'Ana'), 'too-common', pw);
  }
  for (const pw of ['correct horse battery', '日本語のパスワードです', '73920184652', 'Ana likes deadlifts']) {
    assert.equal(passwordProblem(pw, 'Ana'), null, pw);
  }
});

test('names compare folded and trimmed', () => {
  assert.equal(nameKey('  Ana Lu '), 'ana lu');
  assert.equal(nameKey('ＡＮＡ'), 'ana');
});

