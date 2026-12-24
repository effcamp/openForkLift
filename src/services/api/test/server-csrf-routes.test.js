/* Every state-changing route refuses a request another site makes with the owner's cookie (csrfOk in
   server.ts). The list is not written here: it is the route table of the running server
   (print-routes.mjs) and the tRPC router's own mutations, so a new route is tried from the day it is
   added. What is let through is written here, each with why, and the test fails when that list and
   the server disagree in either direction. State-changing means what the origin rule covers: every
   method but GET, HEAD and OPTIONS. Real server.ts in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appRouter } from '../trpc/router.ts';
import { boundPort, recordsReady, rpcMutate, rpcQuery, testToken, withSessions } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://gym.test';
const cookie = { Cookie: `__Host-gymsid=${testToken('u_owner')}` };

/* The routes that let a cross-site request through, and why the owner's cookie is worth nothing on
   them. Before adding one: does it act on anything but what the request's body or its Authorization
   header proves? */
const LET_THROUGH = {
  'POST /api/oauth/register': 'anonymous, off unless OAUTH_REGISTRATION=on; a client can do nothing until the owner approves it',
  'POST /api/oauth/token': 'the code and its verifier, or the refresh token, in the body are the credential',
  'POST /api/oauth/revoke': 'the token in the body is the credential',
  ...Object.fromEntries(['tokenData.put', 'tokenFood.log', 'tokenFood.match', 'tokenFood.remove', 'tokenFood.update', 'tokenFood.writeFood', 'tokenFood.writeRecipe']
    .map(name => [`POST /api/trpc/${name}`, 'only a scoped token in the Authorization header is read']))
};

/* The phone app's page signs in from its own origin, before it has a token. Nothing else takes that
   origin with a cookie. */
const FROM_THE_APP = {
  'POST /api/login/device': 'the password in the body is the credential, and no cookie is set',
  'POST /api/register/device': 'open only while the server has no owner, and no cookie is set'
};

/* What a browser says about a request a page elsewhere made. */
const ELSEWHERE = {
  'another site': { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' },
  'a sibling subdomain, which SameSite=Lax lets the cookie through to': { Origin: 'https://other.gym.test', 'Sec-Fetch-Site': 'same-site' },
  'another site, in a browser without Sec-Fetch-Site': { Origin: 'https://evil.test' },
  'a sandboxed frame': { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' },
  'the phone app, or a page on this machine': { Origin: 'https://localhost', 'Sec-Fetch-Site': 'cross-site' }
};

/* Every optional group of routes on, so all of them are in the table. */
async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-csrfroutes-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), 'c'.repeat(64), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({
    users: [{ id: 'u_owner', name: 'Olga', created: new Date().toISOString(), owner: true }], subs: []
  })));
  const child = spawn(process.execPath, ['--import', './test/print-routes.mjs', 'server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, MCP: 'on', API_TOKENS: 'on', OAUTH_REGISTRATION: 'on', OAUTH_ANON_PER_MIN: '1000', MEDIA_UPLOADS: '1' }
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const told = new Promise(resolve => child.once('message', resolve));
  const api = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  await recordsReady(api, cookie);
  return { api, routes: (await told).routes };
}

const mutations = Object.entries(appRouter._def.procedures).filter(([, p]) => p._def.type === 'mutation').map(([name]) => name);

/* The requests a route's key stands for: itself, one per mutation, or one with a value in its path. */
function requestsOf(key) {
  if (key === 'POST /api/trpc/{path}') return mutations.map(name => `POST /api/trpc/${name}`);
  const request = key.replace('{hash}', 'a'.repeat(64));
  assert.doesNotMatch(request, /[{}]/, `${key}: say here what its path parameter may be`);
  return [request];
}
const stateChanging = routes => routes.filter(key => !/^(GET|HEAD|OPTIONS) /.test(key));

const send = (api, request, headers) => {
  const [method, p] = request.split(' ');
  return fetch(api + p, { method, headers: { 'Content-Type': 'application/json', ...cookie, ...headers }, body: '{}' });
};
/* Refused by the origin rule itself, before any handler ran. */
async function refused(r) {
  const body = await r.json().catch(() => null);
  return r.status === 403 && body?.code === 'origin-mismatch';
}

/* A group of routes whose setting is off here would not be in the table. Seen by its keys, so a key has
   to be written out as 'METHOD /path', as openapi-routes.test.js needs it too. */
test('the table the routes are taken from has every state-changing route server.ts names', async t => {
  const { routes } = await startServer(t);
  const source = fs.readFileSync(path.join(API, 'server.ts'), 'utf8');
  const named = [...source.matchAll(/'((?:POST|PUT|PATCH|DELETE) \/[^']+)'/g)].map(m => m[1]);
  assert.ok(named.length > 10 && mutations.length > 30, 'the route table or the router moved');
  assert.deepEqual([...new Set(named)].filter(key => !routes.includes(key)), [], 'off in this test: turn its setting on in startServer');
});

test('every state-changing route refuses a request another site makes with the owner\'s cookie', async t => {
  const { api, routes } = await startServer(t);
  const requests = stateChanging(routes).flatMap(requestsOf);
  for (const [who, headers] of Object.entries(ELSEWHERE)) {
    const through = [];
    for (const request of requests) {
      const r = await send(api, request, headers);
      const setCookie = r.headers.getSetCookie();
      if (await refused(r)) continue;
      through.push(request);
      // Let through, it still does nothing as the owner: it sets no cookie, and a token's
      // procedure finds no token.
      assert.deepEqual(setCookie, [], `${request} from ${who}`);
      if (request.startsWith('POST /api/trpc/')) assert.equal(r.status, 401, `${request} from ${who}`);
    }
    const expected = { ...LET_THROUGH, ...(headers.Origin === 'https://localhost' ? FROM_THE_APP : {}) };
    assert.deepEqual(new Set(through), new Set(Object.keys(expected)), `let through from ${who}`);
  }
  // None of it signed the owner out, and the same cookie from the app's own page still writes.
  assert.equal((await rpcQuery(api, 'auth.me', undefined, cookie)).body.user.name, 'Olga');
  assert.equal((await rpcMutate(api, 'activity', { active: false }, { ...cookie, Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
});

test('no mutation runs from a GET, which the origin rule does not look at', async t => {
  const { api } = await startServer(t);
  for (const name of mutations) {
    const r = await fetch(`${api}/api/trpc/${name}?input=%7B%7D`, { headers: { ...cookie, ...ELSEWHERE['another site'] } });
    assert.equal(r.status, 405, name);
  }
});
