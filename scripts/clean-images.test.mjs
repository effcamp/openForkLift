import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, keptReleases, plan } from './clean-images.mjs';

const release = (tag_name, more = {}) => ({ tag_name, draft: false, prerelease: false, ...more });
const image = (digest, ...tags) => ({ id: digest, digest, tags });
const digests = (versions) => versions.map((v) => v.digest);

/** As on GHCR: :stable is an index around the release's own manifest; its earlier indexes lost their tag. */
const published = [
  image('index-11', 'stable'), image('m-11', '0.11.0'),
  image('index-10'), image('m-10', '0.10.2'),
  image('index-9'), image('m-9', '0.9.0'),
  image('m-rc', '0.7.1-rc.21'),
];
const inside = { 'index-11': ['m-11'], 'index-10': ['m-10'], 'index-9': ['m-9'] };
const children = (digest) => inside[digest] ?? [];

void test('the latest two releases, by number, without drafts and test releases', () => {
  assert.deepEqual(
    keptReleases([release('v0.9.0'), release('v0.11.0'), release('v0.12.0-rc.3', { prerelease: true }), release('v0.10.2'), release('v0.13.0', { draft: true })]),
    ['0.11.0', '0.10.2'],
  );
  assert.ok(compare('0.10.0', '0.9.0') > 0);
});

void test('keeps the latest release, the one before and :stable; older, -rc and untagged ones go', () => {
  const { keep, remove } = plan(published, ['0.11.0', '0.10.2'], children);
  assert.deepEqual(digests(keep), ['index-11', 'm-11', 'm-10']);
  assert.deepEqual(digests(remove), ['index-10', 'index-9', 'm-9', 'm-rc']);
});

void test('keeps an untagged manifest that a kept image is made of', () => {
  const versions = [image('index-2', 'stable', '0.2.0'), image('amd64-2'), image('index-1', '0.1.0'), image('amd64-1'), image('amd64-0')];
  const parts = (digest) => ({ 'index-2': ['amd64-2'], 'index-1': ['amd64-1'] })[digest] ?? [];
  assert.deepEqual(digests(plan(versions, ['0.2.0', '0.1.0'], parts).remove), ['amd64-0']);
});

void test('leaves what is newer than the latest release, and tags it does not know', () => {
  const versions = [...published, image('m-12', '0.12.0'), image('m-12-rc', '0.12.0-rc.4'), image('other', 'debug')];
  const left = digests(plan(versions, ['0.11.0', '0.10.2'], children).keep);
  for (const digest of ['m-12', 'm-12-rc', 'other']) assert.ok(left.includes(digest));
});

void test('refuses when :stable is not the latest release, or a kept one is missing', () => {
  assert.throws(() => plan([...published, image('m-12', '0.12.0')], ['0.12.0', '0.11.0'], children), /stable is not 0\.12\.0/);
  assert.throws(() => plan(published, ['0.11.0', '0.10.9'], children), /0\.10\.9 is not there/);
  assert.throws(() => plan(published, [], children), /No release/);
});
