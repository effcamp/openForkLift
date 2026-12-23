// Migration 0009 (#487): the check-in's soreness and stress, where 5 was bad, become fresh and calm, where it is good.
// On a database with old, new, empty and odd rows, and with devices that sync before and after it. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator'
import { startPostgres } from '@forklift/test-postgres'
import { changesSince, currentCursor, exchange, loadProfile, migrate, newDayForm, openDb, writeDiff } from '../index.ts'
import type { Db } from '../index.ts'
import { fill } from './fill.ts'

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url))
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

const ROWS: Record<string, unknown> = {
  '2026-12-01': { sleep: 2, energy: 3, sore: 4, stress: 1, lighter: 'load', _ts: 1 }, // old
  '2026-12-02': { sleep: 5, sore: 2, _ts: 2 }, // old, not all answered
  '2026-12-03': { sleep: 5, energy: 1, fresh: 2, calm: 4, _ts: 3 }, // new already
  '2026-12-04': { sleep: 3, energy: 3, _ts: 4 }, // neither asked nor to turn
  '2026-12-05': { _ts: 5 }, // cleared
  '2026-12-06': { sore: 9, stress: '2', energy: 4, _ts: 6 }, // no answers from 1 to 5
  '2026-12-07': { sore: 0, stress: null, _ts: 7 },
  '2026-12-08': { sore: 2.5, stress: [3], _ts: 8 },
  '2026-12-09': { sore: 1, fresh: 2, stress: 5, calm: null, _ts: 9 }, // both: the new one says it
  '2026-12-10': null,
  '2026-12-11': 'sore',
  '2026-12-12': ['sore', 'stress'],
  '2026-12-13': 3,
  '2026-12-14': {}
}
const rows = async () =>
  (await db.$client`select id, seq, edited_at, unit, deleted_at, data from gym.day_forms order by id`).map(r => ({
    ...r,
    seq: Number(r.seq),
    edited: r.edited_at === null ? null : Number(r.edited_at)
  })) as unknown as { id: string; seq: number; edited: number | null; unit: string; data: unknown }[]
/** A day as a device sends it, and what it hears of it. */
const send = async (id: string, at: number, data: unknown) => {
  const { written, records } = await exchange(db, { unit: 'kg', since: 0, edits: [{ kind: 'day_form', id, at, data }] })
  return { written, is: records.find(r => r.id === id)?.data }
}

test('old days are turned round once, in a way that every device pulls them', async () => {
  await cp(MIGRATIONS, dir, { recursive: true })
  const journal = join(dir, 'meta', '_journal.json')
  const all = JSON.parse(await readFile(journal, 'utf8')) as { entries: { idx: number }[] }
  await writeFile(journal, JSON.stringify({ ...all, entries: all.entries.filter(e => e.idx < 9) }))
  await runMigrations(db, {
    migrationsFolder: dir,
    migrationsTable: 'forklift_migrations',
    migrationsSchema: 'drizzle'
  })
  let edited = 1000
  for (const [id, data] of Object.entries(ROWS))
    await db.$client`insert into gym.day_forms (id, date, edited_at, unit, data)
      values (${id}, ${id}, ${edited++}, 'kg', ${JSON.stringify(data)})`
  await db.$client`insert into gym.day_forms (id, deleted_at, data) values ('2026-12-15', now(), '{"sore":5}')`
  await db.$client`insert into gym.day_forms (id) values ('2026-12-16')`
  await db.$client`insert into gym.workouts (id, data) values ('w1', '{"id":"w1","sore":3}')`

  const was = await rows()
  const cursor = await currentCursor(db)
  await migrate(db)
  const now = await rows()

  assert.deepEqual(now[0]?.data, { sleep: 2, energy: 3, fresh: 2, calm: 5, lighter: 'load', _ts: 1 })
  assert.deepEqual(now[1]?.data, { sleep: 5, fresh: 4, _ts: 2 })
  // The code that turns round what comes in later does the same, to every one of them.
  assert.deepEqual(
    now.map(r => r.data),
    was.map(r => newDayForm(r.data))
  )
  // Written (a new place in the sequence), but not edited: only the ones that had something to turn round.
  const turned = ['01', '02', '06', '07', '08', '09', '15'].map(d => '2026-12-' + d)
  assert.deepEqual(
    now.filter((r, i) => r.seq !== was[i]?.seq).map(r => r.id),
    turned
  )
  for (const [i, r] of now.entries()) {
    const { edited, unit } = was[i] ?? {}
    assert.deepEqual([r.edited, r.unit], [edited, unit])
  }
  const pulled = await changesSince(db, cursor)
  assert.deepEqual(pulled.records.map(r => r.id).sort(), turned)
  const [w] = await db.$client`select data from gym.workouts`
  assert.deepEqual(w?.data, { id: 'w1', sore: 3 })

  // Every start runs the migrations; and the same statements once more find nothing to turn (0013 dropped a column
  // they count in).
  await migrate(db)
  await db.$client`alter table gym.day_forms add column version integer`
  for (const part of (await readFile(join(MIGRATIONS, '0009_check-in-answers.sql'), 'utf8')).split(
    '--> statement-breakpoint'
  ))
    await db.$client.unsafe(part)
  await db.$client`alter table gym.day_forms drop column version`
  assert.deepEqual(await rows(), now)
})

test('a device with an edit from before the migration: the later edit wins, in the new form', async () => {
  // Made after the day's last edit: taken, though the row was migrated since.
  const won = await send('2026-12-01', 5000, { sleep: 1, sore: 5, stress: 2, _ts: 11 })
  assert.equal(won.written, 1)
  // Made before it: the migrated row stays, and is what the device hears.
  const lost = await send('2026-12-02', 10, { sleep: 1, sore: 5, _ts: 12 })
  assert.equal(lost.written, 0)
  assert.deepEqual(lost.is, { sleep: 5, fresh: 4, _ts: 2 })
  const { dayForm } = (await loadProfile(db)) as { dayForm: Record<string, unknown> }
  assert.deepEqual(dayForm['2026-12-01'], { sleep: 1, fresh: 1, calm: 4, _ts: 11 })
  assert.deepEqual(dayForm['2026-12-02'], { sleep: 5, fresh: 4, _ts: 2 })
})

test('a device that has a day in the old form still: what it sends is stored in the new form, once, also when it is sent twice', async () => {
  const old = { sleep: 4, energy: 2, sore: 5, stress: 3, _ts: 20 }
  assert.equal((await send('2026-12-20', 6000, old)).written, 1)
  assert.equal((await send('2026-12-20', 6000, old)).written, 0)
  const want = { sleep: 4, energy: 2, fresh: 1, calm: 3, _ts: 20 }
  const stored = () => rows().then(all => all.find(r => r.id === '2026-12-20')?.data)
  assert.deepEqual(await stored(), want)
  // An updated phone sends the day back as it has it: not turned again.
  await send('2026-12-20', 7000, want)
  assert.deepEqual(await stored(), want)
})

test('a whole profile in the old form: written once, and no change the next time', async () => {
  await db.$client`truncate gym.workouts`
  const before = await loadProfile(db)
  const after = { ...before, dayForm: { ...(before.dayForm as object), '2026-12-21': { sore: 2, _ts: 1 } } }
  assert.equal((await writeDiff(db, before, after)).written, 1)
  assert.equal((await writeDiff(db, await loadProfile(db), after)).written, 0)
  const { dayForm } = (await loadProfile(db)) as { dayForm: Record<string, unknown> }
  assert.deepEqual(dayForm['2026-12-21'], { fresh: 4, _ts: 1 })

  await db.$client`truncate gym.day_forms`
  await fill(db, { dayForm: { '2026-12-01': { sore: 2, stress: 2, _ts: 1 } } })
  assert.deepEqual((await loadProfile(db)).dayForm, { '2026-12-01': { fresh: 4, calm: 4, _ts: 1 } })
})
