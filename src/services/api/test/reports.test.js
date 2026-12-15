/* Problem reports (reports.ts): kept once, filed in a private repository only, never twice, and tried
 * again after GitHub was away. GitHub is a stand-in here. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReports, issueBody, issueTitle } from '../reports.ts';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const report = (over = {}) => ({
  id: 'aaaaaaaa-1', at: 1, when: '2026-12-15 15:13:50 (America/Halifax)', route: '/food/foods/new',
  info: { App: '0.6.0', Phone: 'SM-S928W' }, trail: ['15:13:40 screen /food', '15:13:41 tap "Track"'], ...over
});

/* GitHub as far as reports.ts asks it. `fail` answers a request instead of it. */
function fakeGitHub({ isPrivate = true } = {}) {
  const gh = { isPrivate, issues: [], files: {}, calls: [], fail: null };
  gh.fetch = (url, init) => {
    const route = `${init.method} ${url.replace('https://api.github.com/repos/me/reports', '')}`;
    gh.calls.push(route);
    assert.equal(init.headers.Authorization, 'Bearer tok');
    const answer = (status, data) => Promise.resolve(new Response(JSON.stringify(data), { status }));
    const failed = gh.fail?.(route, init);
    if (failed) return failed;
    if (route === 'GET ') return answer(200, { private: gh.isPrivate, default_branch: 'main' });
    if (route.startsWith('GET /issues')) return answer(200, gh.issues);
    if (route.startsWith('PUT /contents/')) {
      const name = route.slice('PUT /contents/'.length);
      if (gh.files[name]) return answer(422, {});
      gh.files[name] = JSON.parse(init.body).content;
      return answer(201, {});
    }
    const issue = { ...JSON.parse(init.body), html_url: `https://github.com/me/reports/issues/${gh.issues.length + 1}` };
    gh.issues.push(issue);
    return answer(201, issue);
  };
  return gh;
}
function make(t, gh, over = {}) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reports-')), 'reports');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const clock = { now: 1_000_000 };
  const log = [];
  const open = () => createReports({ dir, repo: 'me/reports', token: 'tok', version: '0.6.0', fetchImpl: gh.fetch, now: () => clock.now, log: m => log.push(m), ...over });
  return { dir, clock, log, open, reports: open() };
}

void test('a report becomes one issue with its screenshot, however often it is sent', async t => {
  const gh = fakeGitHub();
  const { reports } = make(t, gh);
  const r = report({ note: 'Kicks me back home', screenshot: { data: JPEG } });
  reports.receive(r);
  reports.receive(r);
  await reports.settled();
  reports.receive(r);
  await reports.tick();
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.issues[0].title, 'Kicks me back home');
  assert.deepEqual(gh.issues[0].labels, ['report']);
  assert.match(gh.issues[0].body, /blob\/main\/reports\/aaaaaaaa-1\.jpg\?raw=true/);
  assert.match(gh.issues[0].body, /Phone {3}SM-S928W/);
  assert.equal(gh.files['reports/aaaaaaaa-1.jpg'], JPEG);
  assert.deepEqual(reports.status(), { waiting: 0, problem: null });
});

void test('nothing goes to a public repository, until it is private', async t => {
  const gh = fakeGitHub({ isPrivate: false });
  const { reports, clock } = make(t, gh);
  reports.receive(report({ screenshot: { data: JPEG } }));
  await reports.settled();
  assert.deepEqual(gh.calls, ['GET ']);
  assert.deepEqual(reports.status(), { waiting: 1, problem: 'public' });
  gh.isPrivate = true;
  clock.now += 3600_000;
  await reports.tick();
  assert.equal(gh.issues.length, 1);
});

void test('without the settings reports are kept, and filed once there are some', async t => {
  const gh = fakeGitHub();
  const { reports, dir } = make(t, gh, { token: undefined });
  reports.receive(report());
  await reports.settled();
  assert.deepEqual(reports.status(), { waiting: 1, problem: 'not-set-up' });
  assert.equal(gh.calls.length, 0);
  const later = createReports({ dir, repo: 'me/reports', token: 'tok', version: 'x', fetchImpl: gh.fetch, log: () => {} });
  await later.tick();
  assert.equal(gh.issues.length, 1);
  assert.deepEqual(later.status(), { waiting: 0, problem: null });
});

void test('an issue whose answer was lost is found again, not made twice, after a restart too', async t => {
  const gh = fakeGitHub();
  const { reports, open, clock } = make(t, gh);
  const real = gh.fetch;
  gh.fail = (route, init) => {
    if (route !== 'POST /issues') return null;
    gh.fail = null;
    return real('https://api.github.com/repos/me/reports/issues', init).then(() => { throw new Error('socket hang up'); });
  };
  reports.receive(report({ screenshot: { data: JPEG } }));
  await reports.settled();
  assert.deepEqual(reports.status(), { waiting: 1, problem: 'unreachable' });
  clock.now += 10_000;
  const before = gh.calls.length;
  await reports.tick();
  assert.equal(gh.calls.length, before, 'not asked again at once');
  const restarted = open();
  await restarted.tick();
  assert.equal(gh.issues.length, 1);
  assert.deepEqual(restarted.status(), { waiting: 0, problem: null });
});

void test('a token GitHub refuses is said, and the token is not logged', async t => {
  const gh = fakeGitHub();
  gh.fail = () => Promise.resolve(new Response('{}', { status: 401 }));
  const { reports, log } = make(t, gh);
  reports.receive(report());
  await reports.settled();
  assert.equal(reports.status().problem, 'refused');
  assert.doesNotMatch(log.join('\n'), /tok\b/);
});

void test('what is not a report is refused', t => {
  const { reports, dir } = make(t, fakeGitHub(), { token: undefined });
  assert.throws(() => reports.receive(report({ id: '../../etc/x' })), { status: 400 });
  assert.throws(() => reports.receive(report({ screenshot: { data: Buffer.from('<svg/>').toString('base64') } })), { status: 400 });
  assert.equal(reports.status().waiting, 0);
  for (let i = 0; i < 30; i++) reports.receive(report({ id: `aaaaaaaa-${i}` }));
  assert.throws(() => reports.receive(report({ id: 'aaaaaaaa-30' })), { status: 429 });
  assert.equal(fs.readdirSync(dir).length, 30);
});

void test('filed reports go after 90 days, waiting ones stay', async t => {
  const gh = fakeGitHub();
  const { reports, dir, clock } = make(t, gh);
  reports.receive(report({ screenshot: { data: JPEG } }));
  await reports.settled();
  gh.isPrivate = false;
  reports.receive(report({ id: 'aaaaaaaa-2' }));
  await reports.settled();
  clock.now += 91 * 86400_000;
  reports.receive(report({ id: 'aaaaaaaa-3' }));
  await reports.settled();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['aaaaaaaa-2.json', 'aaaaaaaa-3.json']);
});

void test('text from a report cannot leave its code block, and the issue always fits', () => {
  const body = issueBody({ ...report({ note: '```\n@someone\n````', trail: Array(300).fill('x'.repeat(1000)) }), receivedAt: 1, server: '0.6.0' }, null);
  assert.match(body, /`````text\n```\n@someone\n````\n`````/);
  assert.ok(body.length < 65_000);
  assert.equal(issueTitle({ route: '/food' }), 'Problem on /food');
  assert.ok(issueTitle({ route: '/', note: 'y'.repeat(500) }).length <= 90);
});
