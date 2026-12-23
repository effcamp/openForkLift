/* Shared scaffolding for the api tests.
 *
 * Every module under coach/ resolves DATA_DIR at import time (the same way server.ts does),
 * so a test that wants its own data directory has to set the variable before the first
 * import. Hence dynamic imports everywhere below, and one helper that does it in the right
 * order. node:test runs each file in its own process, so one directory per file is enough.
 */
import { CONTRACT } from '@forklift/contract/breaking';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* The port a spawned server.ts actually bound.
 *
 * Never pick one for it. Opening a listener on 0, reading the port, closing it and handing the
 * number to a child that binds it a process start later leaves a window the kernel re-issues
 * ephemeral ports inside -- 8 repeats in 400 open/close rounds on this box -- and a dozen test
 * files spawn servers at once, so two draw the same number, one child loses the bind and dies,
 * and the other file's server answers on it: a different data dir, a db.json without the test's
 * user, and a 401 where the answer belongs. It cost one unreproducible failure before anyone
 * looked.
 *
 * So the child picks its own port (PORT=0) and says which on its boot line. That line cannot be
 * printed before the socket is bound, which makes it the readiness signal as well -- no polling
 * /api/health, and no waiting on a server that died at boot either.
 *
 * `tail` supplies whatever the caller has collected of the child's output, for the message.
 */
export function boundPort(child, tail = () => '') {
  return new Promise((resolve, reject) => {
    let seen = '';
    const give = setTimeout(() => reject(new Error(`server never announced a port:\n${tail() || seen}`)), 20000);
    const look = d => {
      seen += d;
      const m = /gym-api on :(\d+)/.exec(seen);
      if (!m) return;
      clearTimeout(give);
      child.stdout.off('data', look);
      resolve(+m[1]);
    };
    child.stdout.on('data', look);
    child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${tail() || seen}`)); });
  });
}

export function tempData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-test-'));
  fs.writeFileSync(path.join(dir, 'secret'), 'a'.repeat(64), { mode: 0o600 });
  process.env.DATA_DIR = dir;
  return dir;
}

/* Puts the owner's profile `S` in the database of the server with this data folder, before it starts
   (writeDiff in src/packages/db). */
export async function seedProfile(dataDir, S) {
  const { createDatabaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { migrate, openDb, writeDiff } = await import('@forklift/db');
  const db = openDb(await createDatabaseFor(dataDir), { max: 1 });
  try {
    await migrate(db);
    await writeDiff(db, {}, S);
  } finally { await db.$client.end(); }
}

/* A tRPC answer's content: the procedure's answer, or for a refusal `{ error, code, ...extra }`, the
   message, the app's own code and the fields that came with it (trpc/init.ts errorFormatter), as the
   routes that are not tRPC answer one. Any other JSON is passed on as it is. */
export function flat(answer) {
  if (answer?.result && 'data' in answer.result) return answer.result.data;
  const e = answer?.error;
  if (!e?.data?.httpStatus) return answer;
  return { error: e.message, ...(e.data.appCode ? { code: e.data.appCode } : {}), ...e.data.extra };
}

/* A procedure's path as the app calls it, with the contract it speaks: the sync, and changes to food and health, are
   refused without (docs/API_CONTRACT.md). For a test that sends its own requests. */
export const rpcPath = name => `/api/trpc/${name}${name.includes('?') ? '' : `?contract=${CONTRACT}`}`;
/* The same for a query, with its input. */
export const queryPath = (name, input) =>
  rpcPath(name) + (input === undefined ? '' : '&input=' + encodeURIComponent(JSON.stringify(input)));

/* Calls a tRPC procedure on a running server, a query or a mutation: `{ status, headers, body }`,
   the body `flat`. `headers` sign the caller in. */
export const rpcQuery = (base, name, input, headers = {}) =>
  rpc(base + queryPath(name, input), { headers });
export const rpcMutate = (base, name, input = {}, headers = {}) =>
  rpc(base + rpcPath(name), { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(input) });
async function rpc(url, init) {
  const r = await fetch(url, init);
  return { status: r.status, headers: r.headers, body: flat(await r.json().catch(() => null)) };
}

/* A device's sync call (sync.exchange); with no `edits` it only reads. `headers` sign the owner in. */
export const exchange = (base, headers, input = {}) =>
  rpcMutate(base, 'sync.exchange', { unit: 'kg', since: 0, edits: [], ...input }, { 'Sec-Fetch-Site': 'same-origin', ...headers });
async function exchanged(base, headers, input) {
  const { status, body } = await exchange(base, headers, input);
  if (status !== 200 || body.refused.length) throw new Error(`sync.exchange: ${status} ${JSON.stringify(body)}`);
  return body;
}

/* Makes the owner's profile `S` on a running server, as a device would: every record of `S` edited now, and every
   record `S` no longer has deleted. The server's own readers (reminders, the nudge check, media) see it by the time
   this returns. */
export async function putProfile(base, headers, S) {
  const { splitProfile } = await import('@forklift/db/records');
  const isUnit = x => x.kind === 'setting' && (x.id === 'unit' || x.id === 'unitSet');
  const unit = S.unit === 'lb' ? 'lb' : 'kg';
  const have = (await readRecords(base, headers)).records;
  if (have.some(isUnit) && !have.some(x => isUnit(x) && x.data === unit))
    await rpcMutate(base, 'sync.switchUnit', { unit, convert: false }, { 'Sec-Fetch-Site': 'same-origin', ...headers });
  // Later than what is there, also when that was written in this same millisecond.
  const at = Math.max(Date.now(), ...have.map(x => Math.max(x.at, x.movedAt ?? 0) + 1));
  const want = splitProfile(S).filter(x => !isUnit(x));
  const keys = new Set(want.map(x => x.kind + ':' + x.id));
  const edits = [
    ...want.map(x => ({ kind: x.kind, id: x.id, at, data: x.data, ...(x.ord == null ? {} : { ord: x.ord, movedAt: at }) })),
    ...have.filter(x => !x.deleted && !isUnit(x) && !keys.has(x.kind + ':' + x.id)).map(x => ({ kind: x.kind, id: x.id, at, deleted: true })),
  ];
  for (let i = 0; i < edits.length; i += 500) await exchanged(base, headers, { unit, edits: edits.slice(i, i + 500) });
}

/* Every record of a running server, as a device reads them, and the cursor they were read at. */
export async function readRecords(base, headers, since = 0) {
  const records = [];
  for (let cursor = since; ;) {
    const page = await exchanged(base, headers, { since: cursor });
    records.push(...page.records);
    cursor = page.cursor;
    if (!page.more) return { records, cursor };
  }
}
/* The owner's profile as they make it. */
export async function readProfile(base, headers) {
  const { joinProfile } = await import('@forklift/db/records');
  const { records, cursor } = await readRecords(base, headers);
  return { S: joinProfile(records.filter(x => !x.deleted)), cursor };
}

/* Waits until a server's records are ready (the sync stops answering 503). */
export async function recordsReady(base, headers) {
  for (let i = 0; i < 200; i++) {
    const { status } = await exchange(base, headers, { limit: 1 });
    if (status !== 503) return status;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error('records never came on');
}

/* Fixture dates that follow the calendar.
 *
 * The Coach reads a window that ends today (MAX_WEEKS back from now), so a literal fixture date
 * walks out of it one day and every review test reads an empty log: ten tests failed on
 * 2026-10-12 for no other reason than the date. D() moves a fixture date by whole weeks, the
 * same number for every date in a run, so the newest fixture day (FIXTURE_ANCHOR) lands in the
 * last seven days before today (UTC, as the payload's own dates are). Weekdays and the gaps
 * between fixture dates stay exactly as written, and nothing lands in the future.
 * Write fixtures as D('2026-07-20'), and assertions about them the same way. */
export const FIXTURE_ANCHOR = '2026-07-20';
const DAY_MS = 86400000;
const shiftWeeks = (() => {
  const today = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const anchor = Date.parse(FIXTURE_ANCHOR + 'T00:00:00Z');
  return Math.floor((today - DAY_MS - anchor) / (7 * DAY_MS));
})();
export function D(iso) {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  return new Date(t + shiftWeeks * 7 * DAY_MS).toISOString().slice(0, 10) + String(iso).slice(10);
}

/** A profile that has consented and has some history — the usual starting point. */
export function sampleState(over = {}) {
  return {
    unit: 'kg', lang: 'en', effort: 'rpe', targetW: 80,
    coach: { consent: { agreedAt: new Date().toISOString(), version: 1 }, profile: { goal: 'muscle', daysPerWeek: 3, equipment: ['dumbbell'] } },
    routines: [{
      id: 'r1', name: 'Full body A', emoji: '💪', prog: 'linear',
      ex: [
        { id: '0001', sets: 3, reps: 10, mode: 'reps', weight: 20, prog: 'linear' },
        { id: '0007', sets: 3, sec: 45, mode: 'time' }
      ]
    }],
    week: { 1: 'r1', 3: 'r1', 5: 'r1' },
    dayPlan: {},
    exWeights: { '0001': { w: 20 } },
    bodyweight: [{ d: D('2026-07-01'), w: 78 }, { d: D('2026-07-20'), w: 78.5 }],
    customEx: [],
    workouts: [{
      id: 'w1', d: D('2026-07-20'), name: 'Full body A', start: 1000, end: 1000 + 45 * 60000, vol: 600, prs: [],
      entries: [{
        id: '0001', target: { sets: 3, reps: 10, weight: 20 },
        sets: [{ w: 20, r: 10, done: true, rpe: 9.5 }, { w: 20, r: 9, done: true, rpe: 10 }, { w: 20, r: 8, done: true, rpe: 10 }]
      }]
    }],
    ...over
  };
}



/* Sessions for a test's db.json imported into core.auth_session at the start (auth.ts). A session is a row holding the SHA-256 of a
 * random token, so a test cannot sign one itself the way it once signed a cookie: it writes the
 * row into db.json before the server starts, with a token derived from the profile id, and sends
 * that token (as the `gymsid` cookie or a Bearer). `testToken(uid)` is the same for every call.
 *
 *   fs.writeFileSync(dbFile, JSON.stringify(withSessions({ users: [...] })));
 *   fetch(url, { headers: { Cookie: `gymsid=${testToken(uid)}` } });
 *
 * `opts.expired` lists ids whose session is already over; `opts.kind` is 'browser' or 'device'. */
export const testToken = (uid, tag = '') => 'fls_test' + crypto.createHash('sha256').update(uid + '|' + tag).digest('base64url');
export function sessionRow(uid, { tag = '', kind = 'browser', exp } = {}) {
  const now = Date.now();
  return {
    id: 's_' + crypto.createHash('sha256').update('id|' + uid + '|' + tag).digest('hex').slice(0, 12),
    h: crypto.createHash('sha256').update(testToken(uid, tag)).digest('hex'),
    userId: uid, kind, label: 'test', created: now, lastUsed: now,
    exp: exp !== undefined ? exp : kind === 'browser' ? now + 86400000 : null
  };
}
export function withSessions(db, { expired = [], kind = 'browser' } = {}) {
  const rows = (db.users || []).flatMap(u => [
    sessionRow(u.id, { kind, ...(expired.includes(u.id) ? { exp: Date.now() - 1000 } : {}) }),
    sessionRow(u.id, { kind: 'browser', tag: 'expired', exp: Date.now() - 1000 })
  ]);
  return { ...db, sessions: [...(db.sessions || []), ...rows] };
}
// The token for a payload in the shape tests used to sign (`uid:expiry[:…]`): the profile's live
// session, or its expired one when the expiry has passed. withSessions writes both rows.
export function tokenFor(payload) {
  const [uid, exp] = String(payload).split(':');
  return testToken(uid, +exp && +exp < Date.now() ? 'expired' : '');
}

/* What a test server keeps in the database (core: users, sessions and the rest of what db.json
   held), read from the database the shared test setup gave the server with this data folder
   (src/packages/test-postgres fresh-db.ts). The same shape db.json had. */
export async function readServerDb(dataDir) {
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(dataDir) });
  await c.connect();
  try {
    const users = (await c.query('select data from core.users order by ord')).rows.map(r => r.data);
    const sessions = (await c.query('select data from core.sessions order by ord')).rows.map(r => r.data);
    const out = { users, sessions };
    for (const r of (await c.query('select name, data from core.server_state')).rows) out[r.name] = r.data;
    return out;
  } finally { await c.end(); }
}

/* The rows of core.auth_session (auth.ts) a test server saved. */
export async function authSessions(dataDir) {
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(dataDir) });
  await c.connect();
  try { return (await c.query('select * from core.auth_session order by created_at')).rows; } finally { await c.end(); }
}

/* A statement run in a test server's database. */
export async function authQuery(dataDir, sql, values = []) {
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(dataDir) });
  await c.connect();
  try { return (await c.query(sql, values)).rows; } finally { await c.end(); }
}

/* The rows of one of Better Auth's tables in a test server's database (core.<table>). */
export const authRows = (dataDir, table) => authQuery(dataDir, `select * from core.${table.replace(/[^a-z_]/g, '')}`);

/* Changes a profile in a test server's database while the server is stopped (readServerDb). */
export async function writeServerUser(dataDir, user) {
  const { databaseFor } = await import('@forklift/test-postgres/fresh-db');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: databaseFor(dataDir) });
  await c.connect();
  try { await c.query('update core.users set data = $1, name = $2 where id = $3', [user, user.name ?? null, user.id]); }
  finally { await c.end(); }
}
