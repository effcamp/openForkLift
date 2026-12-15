/* Problem reports (reports.ts): kept once, read with their picture, closed, and let go after a while. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReports } from '../reports.ts';
import { cleaner, createFiling, issueBody, issueTitle } from '../report-filing.ts';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const report = (over = {}) => ({
  id: 'aaaaaaaa-1', at: 1, when: '2026-12-15 15:13:50 (America/Halifax)', route: '/food/foods/new',
  info: { App: '0.6.0', Phone: 'SM-S928W' }, trail: ['15:13:40 screen /food', '15:13:41 tap "Track"'], ...over
});
function make(t) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reports-')), 'reports');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const clock = { now: 1_000_000 };
  return { dir, clock, reports: createReports({ dir, version: '0.6.0', now: () => clock.now }) };
}

void test('a report is kept once, however often it is sent, and read back whole', t => {
  const { reports, clock } = make(t);
  assert.deepEqual(reports.list(false), []);
  const r = report({ note: 'Kicks me back home', screenshot: { data: JPEG } });
  reports.receive(r);
  reports.receive(r);
  clock.now += 1000;
  reports.receive(report({ id: 'aaaaaaaa-2' }));
  assert.deepEqual(reports.list(false).map(x => [x.id, x.note, x.screenshot]), [['aaaaaaaa-2', null, false], ['aaaaaaaa-1', 'Kicks me back home', true]]);
  const one = reports.get('aaaaaaaa-1');
  assert.deepEqual(one.screenshot, { mimeType: 'image/jpeg', data: JPEG });
  assert.deepEqual(one.trail, r.trail);
  assert.equal(one.server, '0.6.0');
  assert.equal(reports.get('aaaaaaaa-2').screenshot, null);
});

void test('a closed report leaves the list, says what became of it, and goes after 90 days', t => {
  const { reports, dir, clock } = make(t);
  reports.receive(report({ screenshot: { data: JPEG } }));
  reports.receive(report({ id: 'aaaaaaaa-2' }));
  reports.close('aaaaaaaa-1', 'fixed in #1');
  assert.deepEqual(reports.list(false).map(x => x.id), ['aaaaaaaa-2']);
  assert.deepEqual(reports.list(true).map(x => x.closed), ['fixed in #1']);
  clock.now += 91 * 86400_000;
  reports.receive(report({ id: 'aaaaaaaa-3' }));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['aaaaaaaa-2.json', 'aaaaaaaa-3.json']);
});

void test('what is not a report is refused, and an id is never a path', t => {
  const { reports, dir } = make(t);
  assert.throws(() => reports.receive(report({ id: '../../etc/x' })), { status: 400 });
  assert.throws(() => reports.receive(report({ screenshot: { data: Buffer.from('<svg/>').toString('base64') } })), { status: 400 });
  assert.deepEqual(reports.list(false), []);
  fs.writeFileSync(path.join(path.dirname(dir), 'outside.json'), JSON.stringify(report()));
  for (const id of ['../outside', 'aaaaaaaa-9', '']) {
    assert.throws(() => reports.get(id), { status: 404 });
    assert.throws(() => reports.close(id, 'x'), { status: 404 });
  }
  for (let i = 0; i < 30; i++) reports.receive(report({ id: `aaaaaaaa-${i}` }));
  assert.throws(() => reports.receive(report({ id: 'aaaaaaaa-30' })), { status: 429 });
});

/* ---------- as GitHub issues (report-filing.ts): GitHub is a stand-in here ---------- */

const CLEAN = cleaner(['https://gym.example.com', undefined]);
function github() {
  const gh = { branch: false, issues: [], files: {}, calls: [], fail: null };
  gh.fetch = (url, init) => {
    const route = `${init.method} ${url.replace('https://api.github.com/repos/me/app', '')}`;
    gh.calls.push(route);
    assert.equal(init.headers.Authorization, 'Bearer tok');
    const answer = (status, data) => Promise.resolve(new Response(JSON.stringify(data), { status }));
    const body = init.body && JSON.parse(init.body);
    const failed = gh.fail?.(route, init);
    if (failed) return failed;
    if (route.startsWith('GET /git/ref/')) return answer(gh.branch ? 200 : 404, {});
    if (route === 'POST /git/trees' || route === 'POST /git/commits') return answer(201, { sha: 'abc' });
    if (route === 'POST /git/refs') { gh.branch = true; return answer(201, { ref: body.ref }); }
    if (route.startsWith('GET /issues')) return answer(200, gh.issues);
    if (route.startsWith('PUT /contents/')) {
      assert.equal(body.branch, 'report-pictures');
      if (!gh.branch) return answer(404, {});
      const name = route.slice('PUT /contents/'.length);
      if (gh.files[name]) return answer(422, {});
      gh.files[name] = body.content;
      return answer(201, {});
    }
    const issue = { ...body, html_url: `https://github.com/me/app/issues/${gh.issues.length + 1}` };
    gh.issues.push(issue);
    return answer(201, issue);
  };
  return gh;
}
function filing(t, gh) {
  const { dir, clock } = make(t);
  const log = [];
  const open = () => createReports({
    dir, version: '0.8.0', now: () => clock.now, log: m => log.push(m),
    fileReport: createFiling({ repo: 'me/app', token: 'tok', clean: CLEAN, fetchImpl: gh.fetch })
  });
  return { dir, clock, log, open, reports: open() };
}

void test('a report becomes one issue with its picture on a branch of its own, however often it is sent', async t => {
  const gh = github();
  const { reports } = filing(t, gh);
  const r = report({ note: 'Kicks me back home', screenshot: { data: JPEG } });
  reports.receive(r);
  reports.receive(r);
  await reports.settled();
  reports.receive(report({ id: 'aaaaaaaa-2' }));
  await reports.settled();
  reports.tick();
  await reports.settled();
  assert.deepEqual(gh.issues.map(i => i.title), ['Kicks me back home', 'Problem on /food/foods/new']);
  assert.deepEqual(gh.issues[0].labels, ['problem-report']);
  assert.match(gh.issues[0].body, /!\[The screen\]\(https:\/\/github\.com\/me\/app\/blob\/report-pictures\/aaaaaaaa-1\.jpg\?raw=true\)/);
  assert.doesNotMatch(gh.issues[1].body, /The screen\]/);
  assert.deepEqual(gh.files, { 'aaaaaaaa-1.jpg': JPEG });
  assert.deepEqual(reports.status(), { waiting: 0, problem: null });
  assert.equal(reports.get('aaaaaaaa-1').issue, 'https://github.com/me/app/issues/1');
});

void test('one kept from before filing was set up is filed then, and a closed one is not', async t => {
  const gh = github();
  const { dir, clock, open } = filing(t, gh);
  const before = createReports({ dir, version: 'x', now: () => clock.now });
  before.receive(report());
  before.receive(report({ id: 'aaaaaaaa-2' }));
  before.close('aaaaaaaa-2', 'done');
  const now = open();
  now.tick();
  await now.settled();
  assert.equal(gh.issues.length, 1);
  clock.now += 91 * 86400_000;
  now.receive(report({ id: 'aaaaaaaa-3' }));
  assert.deepEqual(fs.readdirSync(dir), ['aaaaaaaa-3.json']);
});

void test('an issue whose answer was lost is found again, not made twice, after a restart too', async t => {
  const gh = github();
  const { reports, open, clock } = filing(t, gh);
  const real = gh.fetch;
  gh.fail = (route, init) => {
    if (route !== 'POST /issues') return null;
    gh.fail = null;
    return real('https://api.github.com/repos/me/app/issues', init).then(() => { throw new Error('socket hang up'); });
  };
  reports.receive(report({ screenshot: { data: JPEG } }));
  await reports.settled();
  assert.deepEqual(reports.status(), { waiting: 1, problem: 'unreachable' });
  clock.now += 10_000;
  const before = gh.calls.length;
  reports.tick();
  await reports.settled();
  assert.equal(gh.calls.length, before, 'not asked again at once');
  const restarted = open();
  restarted.tick();
  await restarted.settled();
  assert.equal(gh.issues.length, 1);
  assert.deepEqual(restarted.status(), { waiting: 0, problem: null });
});

void test('a token GitHub refuses is said, and is not logged', async t => {
  const gh = github();
  gh.fail = () => Promise.resolve(new Response('{}', { status: 401 }));
  const { reports, log } = filing(t, gh);
  reports.receive(report());
  await reports.settled();
  assert.deepEqual(reports.status(), { waiting: 1, problem: 'refused' });
  assert.doesNotMatch(log.join('\n'), /tok\b/);
});

void test('no token, key or address of the server gets into an issue', () => {
  const ogt = 'ogt_' + 'aB3-'.repeat(10) + 'xyz';
  const body = issueBody({
    ...report({
      note: `see https://example.org/x, ${ogt} on GYM.example.com`,
      route: '/settings',
      info: { App: '0.8.0', Browser: 'Mozilla/5.0 Chrome/143.0.0.0', Odd: 'Bearer abc.def' },
      trail: [`error: ${ogt}`, 'failed to connect to gym.example.com/10.0.0.5', 'GET https://other.example/a 500', 'github_pat_abc oat_short ort_short', 'eyJhbGciOi.eyJzdWIi.sig']
    }), receivedAt: 1, server: '0.8.0'
  }, null, CLEAN);
  assert.doesNotMatch(body, /ogt_|oat_|ort_|github_pat|abc\.def|eyJ|gym\.example|10\.0\.0\.5|other\.example/i);
  assert.match(body, /https:\/\/example\.org\/x/, 'a link somebody wrote stays');
  assert.match(body, /Chrome\/143\.0\.0\.0/);
  assert.doesNotMatch(issueTitle(report({ note: `${ogt} gym.example.com` }), CLEAN), /ogt_|gym\.example/);
});

void test('text from a report cannot leave its code block, and the issue always fits', () => {
  const body = issueBody({ ...report({ note: '```\n@someone\n````', trail: Array(300).fill('x y '.repeat(250)) }), receivedAt: 1, server: '0.8.0' }, null, CLEAN);
  assert.match(body, /`````text\n```\n@someone\n````\n`````/);
  assert.ok(body.length < 65_000);
  assert.ok(issueTitle({ route: '/', note: 'y'.repeat(500) }, CLEAN).length <= 90);
});
