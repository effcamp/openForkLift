/* How a procedure's failure is answered (trpc/init.ts): a refusal (HttpError) with its own status,
   message, code and headers; anything else as a bare 500 'server error', its message and stack
   kept in the log, never in the answer. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { nodeHTTPRequestHandler } from '@trpc/server/adapters/node-http';
import { publicProcedure, router } from '../trpc/init.ts';
import { HttpError } from '../http-error.ts';

const testRouter = router({
  refused: publicProcedure.query(() => {
    throw new HttpError(429, 'too many requests, try again later', { code: 'locked', extra: { retryAfter: 7 }, headers: { 'Retry-After': '7' } });
  }),
  broken: publicProcedure.query(() => {
    throw new Error('connection to db-host:5432 refused');
  }),
  fine: publicProcedure.query(() => ({ ok: true }))
});

async function serve(t) {
  let saved = 0;
  const ops = { settled: async () => { saved++; } };
  const server = http.createServer((req, res) => {
    void nodeHTTPRequestHandler({
      req, res, router: testRouter, path: new URL(req.url, 'http://x').pathname.slice(1),
      createContext: () => ({ req, res, ops, session: () => null })
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return { get: async p => { const r = await fetch(base + '/' + p); return { status: r.status, headers: r.headers, body: await r.json() }; }, saved: () => saved };
}

void test('a refusal keeps its status, message, code, extra fields and headers', async t => {
  const s = await serve(t);
  const r = await s.get('refused');
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '7');
  assert.equal(r.body.error.message, 'too many requests, try again later');
  assert.equal(r.body.error.data.code, 'TOO_MANY_REQUESTS');
  assert.equal(r.body.error.data.appCode, 'locked');
  assert.deepEqual(r.body.error.data.extra, { retryAfter: 7 });
});

void test('an unexpected error is a 500 that says nothing of what went wrong', async t => {
  const s = await serve(t);
  const r = await s.get('broken');
  assert.equal(r.status, 500);
  assert.equal(r.body.error.message, 'server error');
  assert.equal(r.body.error.data.stack, undefined);
  assert.doesNotMatch(JSON.stringify(r.body), /db-host|5432/);
});

void test('every answer waits for the save in flight', async t => {
  const s = await serve(t);
  assert.equal((await s.get('fine')).status, 200);
  assert.equal(s.saved(), 1);
});
