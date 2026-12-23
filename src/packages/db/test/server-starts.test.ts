// Whether the database was put back to an earlier backup since what a device last heard (#502), on a real Postgres.
// A copy of the whole database is the backup.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { TABLE_NAMES, changesSince, exchange, migrate, noteStart, openDb, serverStart, writeDiff } from '../index.ts'
import type { Db, Heard } from '../index.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let admin: Db
before(async () => {
  pg = await startPostgres()
  admin = openDb(pg.url, { max: 1 })
})
after(async () => {
  await admin?.$client.end()
  await pg?.stop()
})

const urlOf = (name: string) => Object.assign(new URL(pg.url), { pathname: '/' + name }).href
/** Starts a server on a database, as the API does. */
async function start(name: string): Promise<Db> {
  const db = openDb(urlOf(name))
  await migrate(db)
  await noteStart(db)
  return db
}
const copy = (from: string, to: string) => admin.$client.unsafe(`create database ${to} template ${from}`)
let n = 0
/** A server with one workout, and what a device that read it all has heard. */
async function server() {
  const name = `starts_${++n}`
  await admin.$client.unsafe(`create database ${name}`)
  const db = await start(name)
  await write(db, 'w1')
  return { name, db, heard: await pulled(db) }
}
/** A workout made on a device; how far that device has read then. */
async function write(db: Db, id: string) {
  const edit = { kind: 'workout' as const, id, at: Date.now(), data: { id, d: '2026-12-01', entries: [] } }
  const out = await exchange(db, { unit: 'kg', since: 0, edits: [edit] })
  assert.equal(out.written, 1)
  return out.read
}
async function last(db: Db): Promise<string> {
  const { start } = await serverStart(db)
  assert.ok(start)
  return start
}
async function pulled(db: Db): Promise<Heard> {
  const { cursor } = await changesSince(db, 0)
  return { start: await last(db), read: cursor }
}

void test('an ordinary restart is none, whatever was written before and after it', async () => {
  const { name, db, heard } = await server()
  assert.deepEqual(await serverStart(db, heard), { start: heard.start, putBackTo: null })
  await write(db, 'w2')
  await db.$client.end()
  const again = await start(name)
  const now = await serverStart(again, heard)
  assert.equal(now.putBackTo, null)
  assert.notEqual(now.start, heard.start)
  await write(again, 'w3')
  assert.equal((await serverStart(again, heard)).putBackTo, null)
  assert.equal((await serverStart(again, await pulled(again))).putBackTo, null)
  await again.$client.end()
})

void test('put back to a backup from after the start the device heard of', async () => {
  const { name, db, heard } = await server()
  await db.$client.end()
  await copy(name, name + '_b')
  const lost = await start(name)
  const seq = await write(lost, 'w2')
  await lost.$client.end()
  const back = await start(name + '_b')
  // It had read what is gone, before the restart the backup does not know or after it.
  assert.equal((await serverStart(back, { ...heard, read: seq })).putBackTo, heard.read)
  // One that had read no further than the backup goes on.
  assert.equal((await serverStart(back, heard)).putBackTo, null)
  // Also once the server has written more than it lost.
  for (const id of ['x1', 'x2', 'x3']) await write(back, id)
  assert.equal((await serverStart(back, { ...heard, read: seq })).putBackTo, heard.read)
  await back.$client.end()
})

void test('put back to a backup that does not know the start the device heard of', async () => {
  const { name, db, heard } = await server()
  await db.$client.end()
  await copy(name, name + '_b')
  const lost = await start(name)
  const since = await pulled(lost)
  await lost.$client.end()
  const back = await start(name + '_b')
  assert.equal((await serverStart(back, since)).putBackTo, heard.read)
  await back.$client.end()
})

void test('put back to a backup from before starts were noted, and a new server', async () => {
  const { name, db, heard } = await server()
  await db.$client`drop table core.server_starts, core.record_moves`
  await db.$client`create table core.sync_ops (op_id text primary key)`
  for (const table of Object.values(TABLE_NAMES))
    await db.$client.unsafe(`alter table ${table} drop column moved_at, add column version integer not null default 1`)
  await db.$client`delete from drizzle.forklift_migrations where created_at in
    (select created_at from drizzle.forklift_migrations order by created_at desc limit 4)`
  await db.$client.end()
  const back = await start(name)
  assert.equal((await serverStart(back, heard)).putBackTo, heard.read)
  await back.$client.end()
  await admin.$client.unsafe(`create database ${name}_new`)
  const anew = await start(name + '_new')
  assert.equal((await serverStart(anew, heard)).putBackTo, 0)
  await anew.$client.end()
})

void test('two servers on one database: one that starts while the other writes is no restore', async () => {
  const { name, db } = await server()
  let heard = await pulled(db)
  for (let i = 0; i < 15; i++) {
    const [seq, other] = await Promise.all([write(db, `p${i}`), start(name), writeDiff(db, {}, { restSec: i })])
    // As a device that pulls now, and one that only heard its push answered.
    const now = await serverStart(db, heard)
    assert.equal(now.putBackTo, null)
    const pushed = { start: await last(db), read: Math.max(heard.read, seq) }
    assert.equal((await serverStart(other, pushed)).putBackTo, null)
    heard = await pulled(other)
    assert.equal((await serverStart(db, heard)).putBackTo, null)
    await other.$client.end()
  }
  await db.$client.end()
})
