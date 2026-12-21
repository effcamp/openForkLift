// Two requests at once on a real Postgres: a push sent twice, two token writes over one revision, and
// a revision read while a device's change is not committed yet (#192); one record made on two devices,
// and a pull while two pushes overlap (#426). Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import * as mod from '../index.ts'
import {
  openDb,
  migrate,
  importProfile,
  loadProfile,
  applyChanges,
  changesSince,
  currentCursor,
  writeDiff
} from '../index.ts'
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
    /** Waits until `other` is answered, or waits for a lock behind the write that is held. */
    settledOrBehind: async (other: Promise<unknown>) => {
      const ended = Promise.allSettled([other]).then(() => true)
      for (let i = 0; i < 200; i++) {
        if (await Promise.race([ended, new Promise(r => setTimeout(r, 10, false))])) return
        const rows = await gate.$client`select 1 from pg_locks where not granted`
        if (rows.length > 1) return
      }
      throw new Error('the other write neither ended nor waited')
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

const madeOn = (device: string, id: string, at: number): Change => ({
  opId: `${id}-${device}`,
  kind: 'workout',
  id,
  baseVersion: 0,
  at,
  data: { id, d: '2026-12-09', name: device, entries: [] }
})
const nameOf = (data: unknown) => (data as Named).name

// Neither device's record was there when the other one looked, so nothing told the second write
// that it had an edit to compare itself with.
void test('one record made on two devices at once: the older edit does not replace the newer one', async () => {
  const hold = await holdWrites('made-twice')
  let newer: ReturnType<typeof applyChanges>
  let older: ReturnType<typeof applyChanges>
  try {
    newer = applyChanges(db, [madeOn('newer', 'made-twice', 2000)])
    await hold.reached()
    older = applyChanges(db, [madeOn('older', 'made-twice', 1000)])
    await hold.settledOrBehind(older)
  } finally {
    await hold.release()
  }
  const [won] = await newer
  const [lost] = await older
  const made = (await changesSince(db, 0, 10_000)).records.find(r => r.id === 'made-twice')
  assert.equal(nameOf(made?.data), 'newer')
  assert.ok(won?.status === 'ok' && won.version === 1 && won.seq === made?.seq)
  assert.ok(lost?.status === 'kept' && nameOf(lost.record.data) === 'newer', 'the older one hears what the record is')
})

void test('one record made on two devices at once: the newer edit coming second is a version of its own', async () => {
  const hold = await holdWrites('made-again')
  let older: ReturnType<typeof applyChanges>
  let newer: ReturnType<typeof applyChanges>
  try {
    older = applyChanges(db, [madeOn('older', 'made-again', 1000)])
    await hold.reached()
    newer = applyChanges(db, [madeOn('newer', 'made-again', 2000)])
    await hold.settledOrBehind(newer)
  } finally {
    await hold.release()
  }
  const [first] = await older
  const [second] = await newer
  assert.ok(first?.status === 'ok' && first.version === 1)
  assert.ok(second?.status === 'ok' && second.version === 2, 'not the version the other device has the older edit as')
  const made = (await changesSince(db, 0, 10_000)).records.find(r => r.id === 'made-again')
  assert.equal(nameOf(made?.data), 'newer')
})

// The first push has its place in the sequence and is not committed; the second one takes the place
// after it. A pull that got the second alone would ask from past the first ever after.
void test('a pull while two pushes overlap never moves past a change it did not get', async () => {
  const since = await currentCursor(db)
  const hold = await holdWrites('overlap-1')
  let first: ReturnType<typeof applyChanges>
  let second: ReturnType<typeof applyChanges>
  let page: Awaited<ReturnType<typeof changesSince>> | undefined
  try {
    first = applyChanges(db, [madeOn('one', 'overlap-1', 1000)])
    await hold.reached()
    second = applyChanges(db, [madeOn('two', 'overlap-2', 1000)])
    await hold.settledOrBehind(second)
    // It does not wait for either push.
    page = await Promise.race([changesSince(db, since), new Promise<undefined>(r => setTimeout(r, 3000, undefined))])
  } finally {
    await hold.release()
  }
  await Promise.all([first, second])
  assert.ok(page, 'the pull waited for a push')
  const next = await changesSince(db, page.cursor)
  assert.deepEqual([...page.records, ...next.records].map(r => r.id).sort(), ['overlap-1', 'overlap-2'])
})

void test('devices pushing at once while another pulls: it gets every change, and the newest edit of each', async () => {
  const devices = 3
  const other = openDb(pg.url)
  const last = new Map<string, unknown>()
  try {
    let cursor = await currentCursor(db)
    for (let i = 0; i < ROUNDS; i++) {
      // Each device makes the same records in an order of its own, its edits of them at different times.
      const pushes = Array.from({ length: devices }, (_, d) =>
        applyChanges(
          db,
          Array.from({ length: 6 }, (_, n) => (n + d * 2) % 6).map(n =>
            madeOn(`${d}`, `busy-${i}-${n}`, 1000 + ((d + n) % devices))
          )
        )
      )
      const pushed = Promise.all(pushes).then(() => true)
      const pull = async () => {
        const page = await changesSince(other, cursor)
        for (const r of page.records) last.set(r.id, r.data)
        cursor = page.cursor
      }
      do await pull()
      while (!(await Promise.race([pushed, Promise.resolve(false)])))
      await pull()
      for (let n = 0; n < 6; n++)
        assert.equal((Number(nameOf(last.get(`busy-${i}-${n}`))) + n) % devices, devices - 1, `round ${i}, record ${n}`)
    }
  } finally {
    await other.$client.end()
  }
})

void test('a transaction left open by a frozen process does not hold the lock for good', async () => {
  const [set] = await db.$client`show idle_in_transaction_session_timeout`
  assert.equal(set?.idle_in_transaction_session_timeout, '30s')
})
