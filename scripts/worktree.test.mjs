// node --test scripts/
import test from 'node:test'
import assert from 'node:assert/strict'
import { allocateSlot, envBlock, installArgs, mergeEnvLocal, portsFor, validName, PORTS, SLOT_SIZE, BEGIN, END } from './worktree.mjs'

test('each slot gets its own non-overlapping port block', () => {
  const seen = new Set()
  for (let s = 1; s <= 99; s++) {
    for (const p of Object.values(portsFor(s))) {
      assert.ok(!seen.has(p), `port ${p} reused`)
      assert.ok(p < 65536)
      seen.add(p)
    }
  }
  assert.ok(Math.max(...Object.values(PORTS)) < SLOT_SIZE)
})

test('allocateSlot reuses a name and fills gaps', () => {
  assert.equal(allocateSlot({}, 'a'), 1)
  assert.equal(allocateSlot({ a: 1, b: 3 }, 'c'), 2)
  assert.equal(allocateSlot({ a: 1, b: 3 }, 'b'), 3)
  const full = Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`w${i}`, i + 1]))
  assert.throws(() => allocateSlot(full, 'x'))
})

test('mergeEnvLocal puts the block first and keeps the user lines', () => {
  const block = envBlock('demo', 2)
  assert.match(block, /^COMPOSE_PROJECT_NAME=forklift-demo$/m)
  assert.match(block, /^WEB_PORT=20200$/m)
  assert.match(block, /^GYM_API__PORT=20202$/m)
  assert.doesNotMatch(block, /^(PORT|ORIGIN|APP_URL)=/m)

  const fresh = mergeEnvLocal(null, block)
  assert.equal(fresh, block)

  const withUser = mergeEnvLocal('SECRET=1\n', block)
  assert.ok(withUser.startsWith(BEGIN))
  assert.ok(withUser.endsWith('SECRET=1\n'))

  // Rewriting replaces the block in place and never duplicates it or loses user lines.
  const again = mergeEnvLocal(withUser, envBlock('demo', 5))
  assert.equal(again.split(BEGIN).length, 2)
  assert.equal(again.split(END).length, 2)
  assert.match(again, /^WEB_PORT=20500$/m)
  assert.doesNotMatch(again, /20200/)
  assert.ok(again.endsWith('SECRET=1\n'))
})

test('validName', () => {
  for (const ok of ['env-files', 'a', 'dev-env-2']) assert.ok(validName(ok), ok)
  for (const bad of ['', 'Env', '-x', 'a_b', 'a/b', 'x'.repeat(41), undefined]) assert.ok(!validName(bad), String(bad))
})

test('--install all is one pnpm install of the whole workspace', () => {
  assert.deepEqual(installArgs('all'), ['install', '--frozen-lockfile', '--prefer-offline'])
})

test('--install with names filters the workspace by folder', () => {
  assert.deepEqual(installArgs('gym-frontend,nutrition'), [
    'install', '--frozen-lockfile', '--prefer-offline',
    // the API's and the database's folders too: the app's types come from them
    '--filter', './apps/gym/frontend', '--filter', './apps/gym/api', '--filter', './packages/db', '--filter', './apps/nutrition',
  ])
  assert.throws(() => installArgs('gym-frontend,nope'), /unknown nope/)
  assert.throws(() => installArgs(''), /one or more/)
})
