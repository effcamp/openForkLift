/* The outbound rule (net-guard.ts outboundLookup) the MCP connector sign-in uses for a client
 * metadata document: a name that resolves to a private address is refused (DNS rebinding). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outboundLookup } from '../net-guard.ts';

test('the lookup refuses a name that resolves to a private address', async () => {
  const lookup = outboundLookup();
  const all = await new Promise(res => lookup('localhost', { all: true }, e => res(e)));
  assert.equal(all?.code, 'EBLOCKED');
  const one = await new Promise(res => lookup('localhost', {}, e => res(e)));
  assert.equal(one?.code, 'EBLOCKED');
});
