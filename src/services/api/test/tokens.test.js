/* tokens.ts and grants.ts on their own: scope words, which assistants may sign in, what a scope
   reads and what it may write. Making and checking tokens is Better Auth's, tested through the
   routes in server-tokens.test.js and server-oauth.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopedState, mergeScoped, cleanTokenScopes, grantsNothing, readCategories } from '../tokens.ts';
import { scopesFrom, scopeWords, clientHostAllowed, assistantOf, SCOPES } from '../grants.ts';

test('scopes are capped and a token that sees nothing is refused', () => {
  assert.deepEqual(cleanTokenScopes({ notes: 'apply', workouts: 'suggest', plans: 'apply', admin: 'apply' }),
    { workouts: 'off', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'view', nutrition: 'off', reports: 'off', health: 'off', cycle: 'off' });
  assert.ok(grantsNothing(cleanTokenScopes({})));
  assert.ok(!grantsNothing(cleanTokenScopes({ notes: 'view' })));
});

test('scope words: one per category and level, read back to the highest level asked', () => {
  assert.ok(SCOPES.includes('nutrition:view') && SCOPES.includes('plans:apply') && !SCOPES.includes('notes:apply'));
  assert.deepEqual(scopesFrom('workouts:view workouts:apply notes:apply nutrition:view admin:apply offline_access'),
    { workouts: 'apply', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'view', nutrition: 'view', reports: 'off', health: 'off', cycle: 'off' });
  assert.deepEqual(scopeWords({ workouts: 'apply', plans: 'off', notes: 'view' }), ['workouts:apply', 'notes:view']);
});

test('only the allowed hosts may sign in with a metadata document', () => {
  const hosts = ['claude.ai', 'claude.com'];
  assert.ok(clientHostAllowed(hosts, 'https://claude.ai/oauth/mcp-oauth-client-metadata'));
  assert.ok(clientHostAllowed(hosts, 'https://www.claude.com/x.json'));
  for (const bad of ['http://claude.ai/x', 'https://claude.ai:8443/x', 'https://evilclaude.ai/x', 'https://claude.ai.evil.example/x', 'https://u:p@claude.ai/x', 'not a url'])
    assert.ok(!clientHostAllowed(hosts, bad), bad);
  assert.equal(assistantOf('https://claude.ai/oauth/mcp-oauth-client-metadata'), 'claude');
  assert.equal(assistantOf('http://127.0.0.1:3118/callback', 'Claude Code'), 'claude');
  assert.equal(assistantOf('https://chatgpt.com/cb'), 'chatgpt');
  assert.equal(assistantOf('https://example.com/cb'), 'other');
});

const doc = () => ({
  _rev: 4, _wid: 'w4', unit: 'kg', weekStart: 1,
  workouts: [{ id: 'w1', d: '2026-11-01', entries: [] }], exWeights: { '0001': { w: 20 } },
  routines: [{ id: 'r1', name: 'A', ex: [] }], week: { 1: 'r1' }, queue: null,
  bodyweight: [{ d: '2026-11-01', w: 80 }], targetW: 78,
  measurements: [{ d: '2026-11-01', waist: 80 }], dayNotes: { '2026-11-02': { text: 'sick' } },
  customEx: [{ id: 'c1', n: 'Mine' }],
  dayPhotos: { abc: {} }, avatar: { hash: 'x' }, coach: { chat: [] }, active: { started: 1 },
  deleted: { workouts: { w0: 1 } }, edited: { unit: 1 }, _unstamped: {}, integrationsSeen: 1,
});

test('scopedState: a category reads its keys, settings ride along, the never list never does', () => {
  const S = doc();
  const w = scopedState(S, { workouts: 'view' });
  assert.ok(w.workouts && w.exWeights && w.customEx && w.unit === 'kg' && w._rev === 4);
  for (const k of ['routines', 'week', 'bodyweight', 'targetW', 'measurements', 'dayNotes']) assert.equal(k in w, false, k);
  for (const k of ['dayPhotos', 'avatar', 'coach', 'active', 'deleted', 'edited', '_unstamped', 'integrationsSeen']) assert.equal(k in w, false, k);
  const p = scopedState(S, { plans: 'apply' });
  assert.ok(p.routines && p.week && p.customEx && !p.workouts);
  const all = scopedState(S, { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view' });
  for (const k of ['dayPhotos', 'avatar', 'coach', 'active']) assert.equal(k in all, false, k);
  assert.deepEqual(scopedState(S, {}), {}, 'a token that holds nothing reads nothing, settings included');
  assert.deepEqual(readCategories({ workouts: 'view', plans: 'apply', notes: 'off', nutrition: 'off' }), ['workouts', 'plans']);
});

test('scopedState: own sounds never, body facts only with body weight or measurements (v1.4.5)', () => {
  const S = { ...doc(), sounds: [{ id: 's1', name: 'mine', m: { hash: 'a'.repeat(64) } }], heightCm: 181, birthYear: 1990, sex: 'female' };
  const plans = scopedState(S, { plans: 'view' });
  for (const k of ['sounds', 'heightCm', 'birthYear', 'sex']) assert.equal(k in plans, false, k);
  const bw = scopedState(S, { bodyweight: 'view' });
  assert.equal(bw.heightCm, 181); assert.equal(bw.sex, 'female'); assert.equal('sounds' in bw, false);
  assert.equal(scopedState(S, { measurements: 'view' }).birthYear, 1990);
  assert.throws(() => mergeScoped(S, { sounds: [] }, { workouts: 'apply' }), e => e.code === 'scope');
});

// A gym card's value is the code that opens the turnstile. It has no category, and it must not
// ride along as a setting either: no program needs it to read the training.
test('scopedState: gym check-in cards never, whatever the token holds', () => {
  const S = { ...doc(), gymCards: [{ id: 'g1', label: 'My gym', value: 'MEMBER-0001234', fmt: 'code128' }], lastGymCardId: 'g1', checkIn: true };
  const all = { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view' };
  for (const scopes of [{ notes: 'view' }, { workouts: 'view' }, all]) {
    const got = scopedState(S, scopes);
    for (const k of ['gymCards', 'lastGymCardId']) assert.equal(k in got, false, k);
    assert.equal(got.checkIn, true, 'the switch is a setting like any other');
    assert.equal(JSON.stringify(got).includes('MEMBER-0001234'), false);
  }
  assert.throws(() => mergeScoped(S, { gymCards: [] }, all), e => e.code === 'scope');
});

test('mergeScoped: writes what it may, ignores what it read back unchanged, refuses the rest', () => {
  const S = doc();
  const scopes = { workouts: 'apply', plans: 'view' };
  const sent = scopedState(S, scopes);
  sent.workouts = [...sent.workouts, { id: 'w2', d: '2026-11-03', entries: [] }];
  const { next, touched } = mergeScoped(S, sent, scopes);
  assert.equal(next.workouts.length, 2);
  assert.deepEqual(touched, ['workouts']);
  assert.deepEqual(next.dayPhotos, S.dayPhotos, 'what the token never saw stays as stored');
  assert.deepEqual(next.coach, S.coach);
  assert.equal(S.workouts.length, 1, 'the stored copy is not touched');
  // A key it may only see, changed: refused.
  assert.throws(() => mergeScoped(S, { ...sent, routines: [] }, scopes), e => e.status === 403 && e.code === 'scope');
  // A setting: read only.
  assert.throws(() => mergeScoped(S, { unit: 'lb' }, scopes), e => e.code === 'scope');
  // A key it could never read, even sent "unchanged".
  assert.throws(() => mergeScoped(S, { dayPhotos: S.dayPhotos }, scopes), e => e.code === 'scope');
  assert.throws(() => mergeScoped(S, { bodyweight: S.bodyweight }, scopes), e => e.code === 'scope');
  // Bookkeeping is the server's.
  assert.deepEqual(mergeScoped(S, { _rev: 99, _wid: 'x' }, scopes).touched, []);
  // A view-only token writes nothing at all.
  assert.throws(() => mergeScoped(S, { workouts: [] }, { workouts: 'view' }), e => e.code === 'scope');
  // customEx with plans at apply but workouts only at view.
  const r = mergeScoped(S, { customEx: [] }, { plans: 'apply', workouts: 'view' });
  assert.deepEqual(r.touched, ['plans']);
  assert.throws(() => mergeScoped(S, [], scopes), e => e.code === 'bad-state');
  // Keys every object inherits name no category: refused like any other, never a crash.
  for (const k of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.throws(() => mergeScoped(S, JSON.parse(`{"${k}": {"polluted": 1}}`), scopes), e => e.code === 'scope', k);
  }
  assert.equal({}.polluted, undefined);
  assert.equal('constructor' in scopedState({ constructor: 1, workouts: [] }, scopes), true, 'an own key named constructor is a setting');
});

test('mergeScoped: a plans token sets how an exercise is loaded (#1425)', () => {
  const S = { ...doc(), loadKind: { '0001': { kind: 'single', _ts: 1 } }, barWeights: { '0001': 20 } };
  const plans = { plans: 'apply' };
  const a = mergeScoped(S, { loadKind: { '0001': { kind: 'pairs', _ts: 2 } } }, plans);
  assert.equal(a.next.loadKind['0001'].kind, 'pairs');
  assert.deepEqual(a.touched, ['plans']);
  const b = mergeScoped(S, { barWeights: { '0001': 0 } }, plans);
  assert.equal(b.next.barWeights['0001'], 0);
  assert.deepEqual(b.touched, ['plans']);
  assert.equal(S.loadKind['0001'].kind, 'single', 'the stored copy is not touched');
  assert.equal(S.barWeights['0001'], 20);
  assert.throws(() => mergeScoped(S, { loadKind: { '0001': { kind: 'none', _ts: 3 } } }, { workouts: 'apply' }), e => e.code === 'scope');
  assert.throws(() => mergeScoped(S, { barWeights: { '0001': 10 } }, { workouts: 'apply', plans: 'view' }), e => e.code === 'scope');
  const p = scopedState(S, { plans: 'view' });
  assert.deepEqual(p.loadKind, S.loadKind);
  assert.deepEqual(p.barWeights, S.barWeights);
  const bw = scopedState(S, { bodyweight: 'view' });
  assert.equal('loadKind' in bw, false);
  assert.equal('barWeights' in bw, false);
});
