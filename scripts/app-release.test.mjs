import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fingerprint, info, same, shipped } from './app-release.mjs';

void test('the fingerprint follows what ships, not the order it is listed in', () => {
  const a = [['page/index.html', '1'], ['plugin/@capacitor/app', '9.0.2']];
  assert.equal(fingerprint(a), fingerprint([...a].reverse()));
  assert.notEqual(fingerprint(a), fingerprint([['page/index.html', '2'], a[1]]));
  assert.notEqual(fingerprint(a), fingerprint([a[0]]));
});

void test('tests, other channels, notes and the file cap sync rewrites are not in the sideloaded APK', () => {
  const line = (path) => `100644 blob abc\tsrc/apps/android/${path}`;
  const kept = [line('app/build.gradle'), line('app/src/main/java/A.java'), line('app/src/sideload/java/B.java'), line('variables.gradle')];
  const left = ['app/src/test/java/T.java', 'app/src/debug/res/a.xml', 'app/src/play/java/B.java', 'app/src/fdroid/java/B.java', 'README.md', 'capacitor.settings.gradle'].map(line);
  assert.deepEqual(shipped([...kept, ...left, '']), kept);
});

void test('an earlier release is the same app only with the same fingerprint and an APK to point at', () => {
  const was = { version: '0.7.0', url: 'https://example.com/a.apk', sha256: 'x', source: 'abc' };
  assert.equal(same(was, 'abc'), true);
  assert.equal(same(was, 'abd'), false);
  assert.equal(same({ ...was, source: undefined }, undefined), false);
  assert.equal(same({ source: 'abc' }, 'abc'), false);
  assert.equal(same(null, 'abc'), false);
});

void test('android.json says which APK, its size and its hash', () => {
  const apk = join(mkdtempSync(join(tmpdir(), 'apk-')), 'openforklift-0.7.0.apk');
  writeFileSync(apk, 'abc');
  const opts = { apk, version: '0.7.0', code: '7000', url: 'https://example.com/v0.7.0', source: 'f' };
  assert.deepEqual(info(opts), {
    version: '0.7.0',
    versionCode: 7000,
    url: 'https://example.com/v0.7.0/openforklift-0.7.0.apk',
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    size: 3,
    source: 'f',
  });
  assert.throws(() => info({ ...opts, code: 'x' }));
});
