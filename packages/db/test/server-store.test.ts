// The gym API's own state in core (src/server-store.ts), on a real Postgres. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { openDb, migrate, loadServerDb, saveServerDb } from '../src/index.ts'
import type { Db, ServerDb } from '../src/index.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

const owner = { id: 'o1', name: 'Olga', owner: true, admin: true, pw: { h: 'x' } }
const state = (): ServerDb => ({
  users: [owner, { id: 'u2', name: 'Old' }],
  sessions: [{ id: 's_1', h: 'hash1', userId: 'o1', kind: 'browser' }],
  subs: [{ endpoint: 'https://push.example.com/1', keys: {} }],
  apiTokens: []
})

test('nothing saved yet: no state', async () => {
  assert.equal(await loadServerDb(db), null)
})

test('a save and a load give the same state back, order and all', async () => {
  const S = state()
  const saved = await saveServerDb(db, null, S)
  assert.deepEqual(await loadServerDb(db), S)
  // only what changed is written
  const before = (await db.$client<{ t: string }[]>`select max(updated_at)::text as t from core.users`)[0]!.t
  const next = { ...S, sessions: [...S.sessions, { id: 's_2', h: 'hash2', userId: 'o1', kind: 'device' }] }
  const saved2 = await saveServerDb(db, saved, next)
  const after1 = (await db.$client<{ t: string }[]>`select max(updated_at)::text as t from core.users`)[0]!.t
  assert.equal(after1, before, 'the users were not written again')
  assert.deepEqual(
    (await loadServerDb(db))!.sessions.map(s => s.id),
    ['s_1', 's_2']
  )
  // a row and a collection that go are deleted
  const last = { users: [owner], sessions: [next.sessions[1]!], subs: S.subs }
  await saveServerDb(db, saved2, last)
  assert.deepEqual(await loadServerDb(db), last)
})
