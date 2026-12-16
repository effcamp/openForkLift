import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan } from './clean-apks.mjs';

const release = (tag_name, { apk = true, ...more } = {}) => ({
  tag_name, draft: false, prerelease: tag_name.includes('-rc.'),
  assets: [{ name: 'android.json' }, ...(apk ? [{ name: `openforklift-${tag_name.slice(1)}.apk` }] : [])], ...more,
});
const tags = ({ keep, remove }) => ({ keep: keep.map((r) => r.tag_name), remove: remove.map((r) => r.tag_name) });

void test('keeps the five newest APKs, by version and not by the order they come in', () => {
  const releases = ['v0.9.0', 'v0.10.0', 'v0.8.0', 'v0.11.1', 'v0.11.0', 'v0.10.1', 'v0.7.0'].map((t) => release(t));
  assert.deepEqual(tags(plan(releases)), { keep: ['v0.11.1', 'v0.11.0', 'v0.10.1', 'v0.10.0', 'v0.9.0'], remove: ['v0.8.0', 'v0.7.0'] });
});

void test('releases without an APK do not count, so the one phones are pointed at stays', () => {
  const without = ['v0.3.0', 'v0.3.1', 'v0.3.2', 'v0.3.3', 'v0.3.4', 'v0.3.5'].map((t) => release(t, { apk: false }));
  assert.deepEqual(tags(plan([...without, release('v0.2.0')])), { keep: ['v0.2.0'], remove: [] });
});

void test('old test releases lose theirs, one newer than the latest release does not', () => {
  const releases = [release('v0.3.0-rc.9'), release('v0.2.0'), release('v0.2.0-rc.5'), release('v0.4.0', { draft: true })];
  assert.deepEqual(tags(plan(releases)), { keep: ['v0.3.0-rc.9', 'v0.2.0'], remove: ['v0.2.0-rc.5'] });
});

void test('deletes nothing when it finds no release with an APK', () => {
  assert.throws(() => plan([release('v0.3.0', { apk: false })]), /nothing is safe/);
});
