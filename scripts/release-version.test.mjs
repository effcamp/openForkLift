import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bump, bumpLevel, latestStableTag, parseCommit, planRelease, renderNotes, versionCode } from './release-version.mjs';

const c = (subject, body = '', sha = 'abcdef0123456789') => ({ sha, subject, body });

test('parses Conventional Commit headers', () => {
  assert.deepEqual(
    { ...parseCommit(c('feat(gym-api): add sets')) },
    { sha: 'abcdef0123456789', subject: 'feat(gym-api): add sets', type: 'feat', scope: 'gym-api', breaking: false, description: 'add sets' },
  );
  assert.equal(parseCommit(c('fix!: drop old route')).breaking, true);
  assert.equal(parseCommit(c('refactor: x', 'BREAKING CHANGE: the API moved')).breaking, true);
  assert.equal(parseCommit(c('Merge stuff')).type, null);
});

test('bump level: breaking > feat > anything else that changes what runs; the rest releases nothing', () => {
  const p = (...s) => s.map((x) => parseCommit(c(x)));
  assert.equal(bumpLevel(p('fix: a', 'feat: b', 'chore!: c')), 'major');
  assert.equal(bumpLevel(p('fix: a', 'feat: b')), 'minor');
  assert.equal(bumpLevel(p('docs: a', 'fix: b')), 'patch');
  for (const s of ['perf: c', 'refactor(api): d', 'build: e', 'revert: f', 'chore(deps): bump zod']) assert.equal(bumpLevel(p('docs: a', s)), 'patch', s);
  assert.equal(bumpLevel(p('docs: a', 'chore: b', 'ci: d', 'test: e', 'style: f', 'chore(depot): g')), null);
  assert.deepEqual(bump([1, 4, 6], 'major'), [2, 0, 0]);
  assert.deepEqual(bump([1, 4, 6], 'minor'), [1, 5, 0]);
  assert.deepEqual(bump([1, 4, 6], 'patch'), [1, 4, 7]);
});

test('versionCode rises with the version and refuses overflow', () => {
  assert.equal(versionCode([0, 1, 0]), 1000);
  assert.equal(versionCode([1, 4, 6]), 1004006);
  assert.ok(versionCode([2, 0, 0]) > versionCode([1, 999, 999]));
  assert.ok(versionCode([0, 100, 0]) > versionCode([0, 99, 99]));
  assert.ok(versionCode([0, 6, 1]) > 600, 'above 0.6.0, the last release with the old formula');
  assert.throws(() => versionCode([1, 1000, 0]));
  assert.throws(() => versionCode([2100, 0, 0]));
});

test('latest stable tag ignores pre-releases and sorts numerically', () => {
  assert.equal(latestStableTag(['v0.9.0', 'v0.10.0', 'v1.0.0-rc.3', 'nope']).tag, 'v0.10.0');
  assert.equal(latestStableTag(['v1.0.0-rc.1']), null);
});

test('plans the first release from 0.0.0 and test pre-releases', () => {
  const commits = [c('feat: first'), c('docs: readme')];
  assert.deepEqual(
    (({ commits: _, ...r }) => r)(planRelease({ tags: [], commits })),
    { release: true, version: '0.1.0', tag: 'v0.1.0', version_code: 1000, previous: '' },
  );
  const rc = planRelease({ tags: ['v0.1.0', 'v0.2.0-rc.1'], commits: [c('fix: x')], prerelease: 'rc.2' });
  assert.equal(rc.tag, 'v0.1.1-rc.2');
  assert.equal(rc.version_code, 1001);
  assert.equal(rc.previous, 'v0.1.0');
  assert.equal(planRelease({ tags: ['v0.1.0'], commits: [c('chore: x')] }).release, false);
});

test('release notes group user-facing commits', () => {
  const notes = renderNotes(
    [c('feat(app): one', '', 'aaaaaaa111'), c('fix: two', '', 'bbbbbbb222'), c('chore: hidden'), c('chore(deps): bump zod', '', 'ddddddd444'), c('feat!: big', '', 'ccccccc333')].map(parseCommit),
    { repoUrl: 'https://github.com/o/r' },
  );
  assert.match(notes, /### Breaking changes\n\n- big \(\[ccccccc\]\(https:\/\/github.com\/o\/r\/commit\/ccccccc333\)\)/);
  assert.match(notes, /### Features\n\n- \*\*app:\*\* one/);
  assert.match(notes, /### Fixes\n\n- two/);
  assert.match(notes, /### Under the hood\n\n- \*\*deps:\*\* bump zod/);
  assert.doesNotMatch(notes, /hidden/);
  assert.equal(renderNotes([parseCommit(c('chore: x'))]), 'No user-facing changes.\n');
});
