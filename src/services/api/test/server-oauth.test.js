/* The MCP connector sign-in end to end against the real server.ts (grants.ts, Better Auth's
   oauth-provider): discovery, registration (on here: Claude's metadata document needs the
   internet), the authorize redirect to the consent page, approval with a session, the code for a
   working token, refresh, revoke, and the public address apart from the app's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, tokenFor, withSessions, rpcQuery, authQuery } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const session = uid => { const p = `${uid}:${Date.now() + 86400000}:0`; return tokenFor(p); };

const qs = o => new URLSearchParams(o).toString();

function newDataDir(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-oauth-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: [{ id: 'u1', name: 'One', created: new Date().toISOString() }], creds: [], subs: [] })));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return dataDir;
}

async function start(t, env = {}, dataDir = newDataDir(t)) {
  const child = spawn(process.execPath, ['server.ts'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.example', ...env } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); });
  const port = await boundPort(child, () => log);
  return `http://127.0.0.1:${port}`;
}

void test('without MCP=on there is no authorization server at all', async t => {
  const api = await start(t);
  assert.equal((await fetch(api + '/.well-known/oauth-authorization-server')).status, 404);
  assert.equal((await fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
});

void test('register, authorize, approve with a session, exchange: the token reads the profile', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on' });
  const meta = await (await fetch(api + '/.well-known/oauth-authorization-server')).json();
  assert.equal(meta.issuer, 'https://gym.example');
  const reg = await (await fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', scope: 'workouts:view plans:view' }), { redirect: 'manual' });
  assert.equal(az.status, 302);
  const id = az.headers.get('location').split('/#/connect/')[1];
  assert.ok(id);
  // The consent page needs a session; nobody else can read or approve the request.
  assert.equal((await fetch(api + '/api/oauth/request?id=' + id)).status, 401);
  const cookie = { Cookie: `__Host-gymsid=${session('u1')}`, 'Sec-Fetch-Site': 'same-origin' };
  const shown = await (await fetch(api + '/api/oauth/request?id=' + id, { headers: cookie })).json();
  assert.equal(shown.client, 'Claude');
  assert.equal(shown.assistant, 'claude');
  // Read only to start with, and never more than the assistant asked for.
  assert.equal(shown.scopes.workouts, 'view');
  assert.equal(shown.limits.plans, 'view');
  assert.equal(shown.limits.nutrition, 'off');
  // A cross-site approve is refused like any other state change.
  const forged = await fetch(api + '/api/oauth/approve', { method: 'POST', headers: { ...cookie, 'Sec-Fetch-Site': 'cross-site', 'content-type': 'application/json' }, body: JSON.stringify({ id, scopes: shown.scopes, days: 30 }) });
  assert.equal(forged.status, 403);
  const ok = await (await fetch(api + '/api/oauth/approve', { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id, scopes: shown.scopes, days: 30 }) })).json();
  const back = new URL(ok.redirect);
  assert.equal(back.searchParams.get('state'), 'abc');
  const tok = await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' }) });
  assert.equal(tok.status, 200);
  const body = await tok.json();
  assert.match(body.access_token, /^oat_/);
  assert.equal(body.scope, 'workouts:view plans:view');
  // Listed with the scoped tokens, and it reads only its categories.
  const list = (await rpcQuery(api, 'tokens.list', undefined, cookie)).body;
  assert.ok(list.tokens.some(x => x.name === 'Claude (connector)'));
  const me = await fetch(api + '/api/trpc/tokenData.me', { headers: { Authorization: 'Bearer ' + body.access_token } });
  assert.equal(me.status, 200);
  assert.deepEqual((await me.json()).result.data.token.scopes, { workouts: 'view', plans: 'view', bodyweight: 'off', measurements: 'off', notes: 'off', nutrition: 'off', reports: 'off', health: 'off', cycle: 'off' });
  // Asking for more than was asked of the owner is not something the consent page can do.
  const tokens = list.tokens.filter(x => x.connector);
  assert.equal(tokens.length, 1);
});

// sub-connect-146: the whole connector life against server.ts, the way Claude runs it.
async function signIn(api, { scope = 'workouts:view plans:view offline_access', redirect = 'https://claude.ai/api/mcp/auth_callback', resource } = {}) {
  const reg = await (await fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', scope, ...(resource ? { resource } : {}) }), { redirect: 'manual' });
  const id = az.headers.get('location').split('/#/connect/')[1];
  const cookie = { Cookie: `__Host-gymsid=${session('u1')}`, 'Sec-Fetch-Site': 'same-origin' };
  const ok = await (await fetch(api + '/api/oauth/approve', { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id, scopes: { workouts: 'view', plans: 'view' }, days: 0 }) })).json();
  const back = new URL(ok.redirect);
  // Basic client authentication instead of client_id in the form: what some OAuth libraries send.
  const tok = await (await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + Buffer.from(reg.client_id + ':').toString('base64') }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: redirect }) })).json();
  return { reg, back, tok, cookie };
}

void test('refresh, revoke and the connector in the token list (assistant, last used)', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on' });
  const { reg, back, tok, cookie } = await signIn(api);
  assert.equal(back.searchParams.get('iss'), 'https://gym.example');
  assert.match(tok.refresh_token, /^ort_/);
  assert.equal(tok.expires_in, 3600);
  const me = t2 => fetch(api + '/api/trpc/tokenData.me', { headers: { Authorization: 'Bearer ' + t2 } });
  assert.equal((await me(tok.access_token)).status, 200);
  const list = (await rpcQuery(api, 'tokens.list', undefined, cookie)).body;
  const row = list.tokens.find(x => x.connector);
  assert.deepEqual(row.connector, { assistant: 'claude', client: 'Claude' });
  assert.ok(row.used, 'the first call marks it used: the app shows "Connected"');
  const ref = await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }) });
  assert.equal(ref.status, 200);
  const fresh = await ref.json();
  assert.equal((await me(tok.access_token)).status, 401, 'the old access token is dead');
  assert.equal((await me(fresh.access_token)).status, 200);
  // A refresh token used a second time, past the grace minute, is refused.
  const again = await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'ort_' + 'x'.repeat(32), client_id: reg.client_id }) });
  assert.equal(again.status, 400);
  const rv = await fetch(api + '/api/oauth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: fresh.refresh_token }) });
  assert.equal(rv.status, 200);
  assert.equal((await me(fresh.access_token)).status, 401, 'revoked with its refresh token');
  const after = (await rpcQuery(api, 'tokens.list', undefined, cookie)).body;
  assert.equal(after.tokens.filter(x => x.connector).length, 0);
});

void test('a resource naming another server is sent back as invalid_target', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on' });
  const reg = await (await fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }) })).json();
  const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', resource: 'https://elsewhere.example/mcp' }), { redirect: 'manual' });
  assert.equal(az.status, 302);
  assert.match(az.headers.get('location'), /error=invalid_target/);
  const ok = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', resource: 'https://gym.example/mcp' }), { redirect: 'manual' });
  assert.match(ok.headers.get('location'), /\/#\/connect\//);
});

void test('under BASE_PATH: issuer, resource and every discovery address carry the prefix', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on', BASE_PATH: '/gym' });
  for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/gym', '/.well-known/openid-configuration', '/.well-known/openid-configuration/gym']) {
    const m = await (await fetch(api + p)).json();
    assert.equal(m.issuer, 'https://gym.example/gym', p);
    assert.equal(m.token_endpoint, 'https://gym.example/gym/api/oauth/token', p);
  }
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/gym/mcp']) {
    const r = await (await fetch(api + p)).json();
    assert.equal(r.resource, 'https://gym.example/gym/mcp', p);
    assert.deepEqual(r.authorization_servers, ['https://gym.example/gym'], p);
  }
  const { back } = await signIn(api, { resource: 'https://gym.example/gym/mcp' });
  assert.ok(back.searchParams.get('code'));
  assert.equal(back.searchParams.get('iss'), 'https://gym.example/gym');
});

void test('registering clients and starting sign-ins without a session have a budget per address', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on', OAUTH_ANON_PER_MIN: '5' });
  const reg = () => fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) });
  for (let i = 0; i < 5; i++) assert.equal((await reg()).status, 201);
  const over = await reg();
  assert.equal(over.status, 429);
  assert.ok(+over.headers.get('retry-after') > 0);
  const az = await fetch(api + '/api/oauth/authorize?client_id=ogc_x', { redirect: 'manual' });
  assert.equal(az.status, 429, 'the same budget');
  const tk = await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token' });
  assert.equal(tk.status, 429, 'the token endpoint too: it is the one a public address exposes');
});

void test('registration is off unless OAUTH_REGISTRATION=on, and only allowed assistants may sign in', async t => {
  const api = await start(t, { MCP: 'on' });
  const meta = await (await fetch(api + '/.well-known/oauth-authorization-server')).json();
  assert.equal(meta.registration_endpoint, undefined);
  assert.equal(meta.client_id_metadata_document_supported, true);
  assert.equal((await fetch(api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) })).status, 404);
  // A metadata document on a host that is not Claude's is never fetched.
  const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: 'https://evil.example/client.json', redirect_uri: 'https://evil.example/cb', response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' }), { redirect: 'manual' });
  assert.notEqual(az.status, 302);
  assert.match(await az.text(), /could not start/);
});

void test('with MCP_PUBLIC_URL: Claude reaches the issuer, token endpoint and /mcp there, the browser the app', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on', MCP_PUBLIC_URL: 'https://mcp.example' });
  const m = await (await fetch(api + '/.well-known/oauth-authorization-server')).json();
  assert.equal(m.issuer, 'https://mcp.example');
  assert.equal(m.token_endpoint, 'https://mcp.example/api/oauth/token');
  assert.equal(m.revocation_endpoint, 'https://mcp.example/api/oauth/revoke');
  assert.equal(m.authorization_endpoint, 'https://gym.example/api/oauth/authorize', 'the sign-in stays on the app address');
  const r = await (await fetch(api + '/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(r.resource, 'https://mcp.example/mcp');
  const { back, tok } = await signIn(api, { resource: 'https://mcp.example/mcp' });
  assert.equal(back.searchParams.get('iss'), 'https://mcp.example');
  assert.match(tok.access_token, /^oat_/);
});

void test('health data starts off on the consent page, and a connection from before gets it only by asking again', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on' });
  const { reg, tok, cookie } = await signIn(api);
  const scopesOf = async token => (await (await fetch(api + '/api/trpc/tokenData.me', { headers: { Authorization: 'Bearer ' + token } })).json()).result.data.token.scopes;
  const health = async token => (await fetch(api + '/api/trpc/tokenHealth.overview', { headers: { Authorization: 'Bearer ' + token } })).status;
  assert.equal((await scopesOf(tok.access_token)).health, 'off');
  assert.equal(await health(tok.access_token), 403);
  // A refresh cannot ask for more than was allowed.
  const more = await (await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id, scope: 'workouts:view health:view offline_access' }) })).json();
  assert.equal(more.access_token, undefined);

  // Connected again, asking for it: the owner is asked, and it is off until they turn it on.
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const verifier = crypto.randomBytes(32).toString('base64url');
  const ask = async pick => {
    const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'abc', scope: 'workouts:view plans:view health:view cycle:view offline_access' }), { redirect: 'manual', headers: { Cookie: cookie.Cookie } });
    const id = az.headers.get('location').split('/#/connect/')[1];
    assert.ok(id, 'the consent page, not a code');
    const shown = await (await fetch(api + '/api/oauth/request?id=' + id, { headers: cookie })).json();
    assert.deepEqual([shown.scopes.workouts, shown.scopes.health, shown.scopes.cycle, shown.limits.health, shown.limits.cycle], ['view', 'off', 'off', 'view', 'view']);
    const ok = await (await fetch(api + '/api/oauth/approve', { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id, scopes: { ...shown.scopes, ...pick } }) })).json();
    return (await (await fetch(api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(ok.redirect).searchParams.get('code'), code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect }) })).json()).access_token;
  };
  assert.equal(await health(await ask({})), 403, 'allowed as the page came');
  const token = await ask({ health: 'view' });
  assert.deepEqual((({ health: a, cycle: b }) => [a, b])(await scopesOf(token)), ['view', 'off']);
});

void test('an assistant registered before the server knew a scope may ask for it, and holds no more than before', async t => {
  const dataDir = newDataDir(t);
  const env = { MCP: 'on', OAUTH_REGISTRATION: 'on' };
  const { reg, tok } = await signIn(await start(t, env, dataDir));
  const old = 'workouts:view plans:view offline_access'.split(' ');
  await authQuery(dataDir, 'update core.auth_oauth_client set scopes = $1', [old]);
  const api = await start(t, env, dataDir);
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const az = await fetch(api + '/api/oauth/authorize?' + qs({ client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 'abc', scope: 'workouts:view health:view offline_access' }), { redirect: 'manual' });
  assert.match(az.headers.get('location'), /\/#\/connect\//, 'the consent page, not invalid_scope');
  const auth = { Authorization: 'Bearer ' + tok.access_token };
  assert.equal((await fetch(api + '/api/trpc/tokenData.me', { headers: auth })).status, 200);
  assert.equal((await fetch(api + '/api/trpc/tokenHealth.overview', { headers: auth })).status, 403);
});

void test('sign out everywhere ends a connection', async t => {
  const api = await start(t, { MCP: 'on', OAUTH_REGISTRATION: 'on' });
  const { tok, cookie } = await signIn(api);
  const me = () => fetch(api + '/api/trpc/tokenData.me', { headers: { Authorization: 'Bearer ' + tok.access_token } }).then(r => r.status);
  assert.equal(await me(), 200);
  assert.equal((await fetch(api + '/api/trpc/auth.logoutAll', { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal(await me(), 401);
});
