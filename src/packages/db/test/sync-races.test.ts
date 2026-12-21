// Two requests at once on a real Postgres (#192): a push sent twice, two token writes over one
// revision, and a revision read while a device's change is not committed yet. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import * as mod from '../index.ts'
import { openDb, migrate, importProfile, loadProfile, applyChanges, currentCursor, writeDiff } from '../index.ts'
import type { Change, Db } from '../index.ts'
import { SAMPLE } from './sample.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
const ROUNDS = 25

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
  await importProfile(db, SAMPLE)
  // Every connection open before the first round, so the two requests of a round really overlap.
  await Promise.all(Array.from({ length: 5 }, () => db.$client`select pg_sleep(0.05)`))
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

type Named = { id: string; name?: string }
const routinesOf = (S: Record<string, unknown>) => S.routines as Named[]
const renamed = (S: Record<string, unknown>, name: string) => ({
  ...S,
  routines: routinesOf(S).map((r, i) => (i ? r : { ...r, name }))
})

async function versionOf(id: string): Promise<number> {
  const [row] = await db.$client<{ version: number }[]>`select version from gym.workouts where id = ${id}`
  return row?.version ?? 0
}

/** Holds back whoever inserts into `table` with the id `id`, once their row (and its place in the
    sequence) is made and before they commit, until `release`. */
async function holdWrites(id: string) {
  const gate = openDb(pg.url, { max: 1 })
  await gate.$client.unsafe(`
    create or replace function gym.test_gate() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock_shared(424242); return null; end $$;
    create or replace trigger test_gate after insert or update on gym.workouts
      for each row when (new.id = '${id}') execute function gym.test_gate()`)
  await gate.$client`select pg_advisory_lock(424242)`
  return {
    /** Waits until a write is held. */
    reached: async () => {
      for (let i = 0; i < 200; i++) {
        const rows = await gate.$client`
          select 1 from pg_locks where locktype = 'advisory' and objid = 424242 and not granted`
        if (rows.length) return
        await new Promise(r => setTimeout(r, 10))
      }
      throw new Error('no write was held')
    },
    release: async () => {
      await gate.$client`select pg_advisory_unlock(424242)`
      await gate.$client`drop trigger if exists test_gate on gym.workouts`
      await gate.$client.end()
    }
  }
}

void test('the same push sent twice at once: both get the one stored result, and it is written once', async () => {
  for (let i = 0; i < ROUNDS; i++) {
    const id = `twice-${i}`
    const push: Change[] = ['a', 'b'].map((n, ord) => ({
      opId: `${id}-${n}`,
      kind: 'workout',
      id: `${id}-${n}`,
      baseVersion: 0,
      at: 1000 + i,
      ord,
      data: { id: `${id}-${n}`, d: '2026-12-07', entries: [] }
    }))
    const [one, two] = await Promise.all([applyChanges(db, push), applyChanges(db, push)])
    assert.deepEqual(one, two)
    assert.ok(one.every(r => r.status === 'ok' && r.version === 1))
    const rows = await db.$client<{ version: number }[]>`
      select version from gym.workouts where id like ${id + '-%'}`
    assert.deepEqual(
      rows.map(r => r.version),
      [1, 1]
    )
  }
})

void test('the same change of a record that exists, sent twice at once, is written once', async () => {
  for (let i = 0; i < ROUNDS; i++) {
    const was = await versionOf('twice-0-a')
    const push: Change[] = [
      {
        opId: `again-${i}`,
        kind: 'workout',
        id: 'twice-0-a',
        baseVersion: was,
        at: 2000 + i,
        data: { id: 'twice-0-a', d: '2026-12-07', name: `Round ${i}`, entries: [] }
      }
    ]
    const answers = await Promise.all([applyChanges(db, push), applyChanges(db, push), applyChanges(db, push)])
    assert.deepEqual(answers[1], answers[0])
    assert.deepEqual(answers[2], answers[0])
    assert.equal(await versionOf('twice-0-a'), was + 1)
  }
})

void test('two writes over one revision at once: one lands, the other is refused and writes nothing', async () => {
  for (let i = 0; i < ROUNDS; i++) {
    const rev = await currentCursor(db)
    const S = await loadProfile(db)
    const names = [`One ${i}`, `Two ${i}`]
    const done = await Promise.allSettled(names.map(n => writeDiff(db, S, renamed(S, n), Date.now(), rev)))
    const won = done.findIndex(r => r.status === 'fulfilled')
    assert.deepEqual(done.map(r => r.status).sort(), ['fulfilled', 'rejected'])
    const lost = done[1 - won]
    assert.ok(lost?.status === 'rejected' && lost.reason instanceof mod.RevisionMoved)
    assert.equal(routinesOf(await loadProfile(db))[0]?.name, names[won])
  }
})

void test('a write over a revision that moved writes nothing; over the current one it goes in', async () => {
  const rev = await currentCursor(db)
  const S = await loadProfile(db)
  await assert.rejects(writeDiff(db, S, renamed(S, 'Stale'), Date.now(), rev - 1), mod.RevisionMoved)
  assert.equal(await currentCursor(db), rev)
  assert.equal((await writeDiff(db, S, renamed(S, 'Fresh'), Date.now(), rev)).written, 1)
})

// The sequence moves before the write that moved it commits: a revision read right then would
// name a change the profile read beside it does not have, and a write over it would undo it.
void test("a revision to write over waits for a device's change that is not committed yet", async () => {
  const hold = await holdWrites('slow')
  let pushing: ReturnType<typeof applyChanges>
  let reading: Promise<[number, Record<string, unknown>]>
  try {
    const data = { id: 'slow', d: '2026-12-08', entries: [] }
    pushing = applyChanges(db, [
      { opId: 'slow-1', kind: 'workout', id: 'slow', baseVersion: 0, at: 5000, ord: 99, data }
    ])
    await hold.reached()
    reading = mod.settledCursor(db).then(async rev => [rev, await loadProfile(db)])
    const first = await Promise.race([reading.then(() => 'read'), new Promise(r => setTimeout(r, 300, 'waits'))])
    assert.equal(first, 'waits')
  } finally {
    await hold.release()
  }
  const [pushed] = await pushing
  const [rev, S] = await reading
  assert.ok(pushed?.status === 'ok' && pushed.seq === rev)
  assert.ok((S.workouts as Named[]).some(w => w.id === 'slow'))
})
