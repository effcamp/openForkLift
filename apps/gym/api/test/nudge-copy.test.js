// nudge-copy.ts is generated from the frontend's English pool and locale packs (the api image has
// no frontend to read them from at runtime). A string changed on one side only fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('api/nudge-copy.ts matches the frontend strings (node scripts/build-nudge-copy.mjs)', async t => {
  if (!['nudge.js', 'nudge.ts'].some(f => fs.existsSync(path.join(API, '..', 'frontend', 'src', 'lib', f)))) { t.skip('no frontend next to the api'); return; }
  const { buildNudgeCopy } = await import('../scripts/build-nudge-copy.mjs');
  assert.equal(fs.readFileSync(path.join(API, 'nudge-copy.ts'), 'utf8'), await buildNudgeCopy(),
    'api/nudge-copy.ts is out of date: run node scripts/build-nudge-copy.mjs in api/');
});
