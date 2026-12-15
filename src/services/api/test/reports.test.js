/* Problem reports (reports.ts): kept once, read with their picture, closed, and let go after a while. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReports } from '../reports.ts';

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
