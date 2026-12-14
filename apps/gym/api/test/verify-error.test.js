import test from 'node:test';
import assert from 'node:assert/strict';
import { originHint } from '../verify-error.ts';


test('a refused write names the setting that fixes it when the browser is just at another address', () => {
  const line = originHint('POST /api/data', 'http://10.11.0.4:3030', 'http://localhost:8080', undefined);
  assert.match(line, /^refused cross-origin POST \/api\/data: origin="http:\/\/10\.11\.0\.4:3030" expected=http:\/\/localhost:8080/);
  assert.match(line, /set ORIGIN=http:\/\/10\.11\.0\.4:3030 on the api service/);
});

test('a page on another site is not told to change ORIGIN', () => {
  const line = originHint('POST /api/data', 'https://evil.test', 'https://gym.test', 'cross-site');
  assert.doesNotMatch(line, /set ORIGIN/);
  assert.match(line, /sec-fetch-site="cross-site"/);
});

test('an Origin header cannot add a line or a suggestion of its own', () => {
  const line = originHint('POST /api/data', 'http://a\nrefused cross-origin fake', 'https://gym.test');
  assert.equal(line.split('\n').length, 1);
  assert.doesNotMatch(line, /set ORIGIN/);
  assert.match(originHint('POST /api/data', undefined, 'https://gym.test'), /origin=\(none\)/);
  assert.doesNotMatch(originHint('POST /api/data', 'null', 'https://gym.test'), /set ORIGIN/);
});

