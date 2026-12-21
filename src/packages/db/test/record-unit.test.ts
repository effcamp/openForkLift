// Migration 0007 on a database that has records already: each is in the unit the profile is in. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator'
import { startPostgres } from '@forklift/test-postgres'
import { changesSince, migrate, openDb } from '../index.ts'
import type { Db } from '../index.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
let dir: string

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  dir = await mkdtemp(join(tmpdir(), 'forklift-migrations-'))
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
  await rm(dir, { recursive: true, force: true })
})

test('what is there already gets the unit of the profile, without counting as written', async () => {
  await cp(fileURLToPath(new URL('../migrations', import.meta.url)), dir, { recursive: true })
  const journal = join(dir, 'meta', '_journal.json')
  const all = JSON.parse(await readFile(journal, 'utf8')) as { entries: { idx: number }[] }
  await writeFile(journal, JSON.stringify({ ...all, entries: all.entries.filter(e => e.idx < 7) }))
  await runMigrations(db, {
    migrationsFolder: dir,
    migrationsTable: 'forklift_migrations',
    migrationsSchema: 'drizzle'
  })

  await db.$client`insert into gym.settings (id, data) values ('unit', '"lb"')`
  await db.$client`insert into gym.workouts (id, data) values ('w1', '{"id":"w1"}')`
  await db.$client`insert into core.day_notes (id, date, data) values ('2026-12-01', '2026-12-01', '{"text":"x"}')`
  const seqs = async () => (await db.$client`select seq from gym.workouts`).map(r => String(r.seq))
  const was = await seqs()

  await migrate(db)
  const { records } = await changesSince(db, 0)
  assert.deepEqual(
    records.map(r => [r.id, r.unit]),
    [
      ['unit', 'lb'],
      ['w1', 'lb'],
      ['2026-12-01', 'lb']
    ]
  )
  assert.deepEqual(await seqs(), was)
})
