// The pretend server the app's tests sync with (pretend-server.ts) and the real one (sync.ts, on Postgres) get the
// same random list of sync calls, pushes, pulls, an assistant's writes, starts and backups put back, and have to answer the same.
// Needs Docker.
// More of it: SIM_RUNS=2000 SIM_FROM=1 node --test test/pretend-server.test.ts
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  TABLE_NAMES,
  applyChanges,
  changesSince,
  exchange,
  loadProfile,
  migrate,
  noteStart,
  openDb,
  serverStart,
  switchUnit,
  writeDiff,
  writeProfile
} from '../index.ts'
import type { Change, ChangeResult, Db, Heard, RecordEdit, SyncedRecord } from '../index.ts'
import { pretendServer } from './pretend-server.ts'
import type { Backup } from './pretend-server.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
let clock = 0

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
  mock.method(Date, 'now', () => clock)
})
after(async () => {
  mock.restoreAll()
  await db?.$client.end()
  await pg?.stop()
})

type Doc = Record<string, unknown>
type Item = { id: string; [key: string]: unknown }

const START = Date.UTC(2026, 11, 1, 12)
const first = (): Doc => ({
  unit: 'kg',
  restSec: 90,
  workouts: [
    { id: 'w1', d: '2026-12-01', entries: [{ id: 'bench', sets: [{ w: 80, r: 5 }] }] },
    { id: 'w2', d: '2026-12-02', entries: [] },
    { id: 'w3', d: '2026-12-03', entries: [] }
  ],
  routines: ['r1', 'r2', 'r3', 'r4'].map(id => ({ id, name: id })),
  bodyweight: [{ d: '2026-12-01', w: 80, t: 1 }],
  exNotes: { bench: 'grip' },
  customEx: [{ id: 'own', n: 'My bar', eq: 'barbell' }],
  exWeights: { bench: { w: 80 }, pinned: { w: 20.4117 } },
  exUnit: { pinned: { unit: 'lb', _ts: 1 } },
  barWeights: { own: 15, '0025': 12.5 },
  targetW: 78,
  dayForm: { '2026-12-01': { sleep: 3 } }
})

const lift = (w: number) => ({ id: 'bench', sets: [{ w, r: 5 }] })

function randomness(seed: number) {
  let x = seed
  const rnd = (n: number) => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0
    return (x >>> 8) % n
  }
  return { rnd, pick: <T>(list: readonly T[]): T => list[rnd(list.length)] as T }
}
type Random = ReturnType<typeof randomness>

// One change a device may send: on the version that is there, an older one or one it never had, by a clock that is
// right, behind or ahead, in either unit or saying none, whole, deleted or not a change at all.
function randomChange({ rnd, pick }: Random, versions: ReadonlyMap<string, number>, sent: string[], n: number) {
  const [kind, id, data] = pick([
    [
      'workout',
      pick(['w1', 'w2', 'w3', 'w4', 'w5']),
      { d: '2026-12-0' + (1 + rnd(9)), entries: [lift(60 + rnd(9))], note: 'n' + n }
    ],
    ['workout', pick(['w1', 'w2', 'w3']), { note: 'same', entries: [] }],
    ['routine', pick(['r1', 'r2', 'r3', 'r4', 'r5']), { name: 'n' + n }],
    ['weigh_in', pick(['2026-12-01.0', 'b2']), { d: '2026-12-01', at: pick(['07:00', null]), w: 80 + rnd(5) }],
    ['map_entry', 'barWeights:' + pick(['own', '0025']), pick([20, 15, 45, 0])],
    ['map_entry', 'exWeights:pinned', { w: 10 + rnd(9) }],
    ['map_entry', pick(['exNotes:bench', 'exNotes:squat', 'nomap']), 'note ' + rnd(3)],
    ['day_form', '2026-12-0' + (1 + rnd(3)), pick([{ sleep: rnd(6) }, { sore: rnd(7), stress: 2 }])],
    ['setting', 'restSec', 60 + rnd(3)],
    ['setting', 'unit', pick(['kg', 'lb'])],
    ['setting', 'unitSet', { at: n, convert: rnd(2) > 0 }],
    ['nonsense', 'x', {}]
  ] as const)
  const version = versions.get(kind + ':' + id) ?? 0
  const change: Doc = {
    opId: sent.length && !rnd(8) ? pick(sent) : 'op' + n,
    kind,
    id,
    baseVersion: pick([version, version, version, Math.max(0, version - 1), 0, version + 1]),
    at: pick([clock, clock, clock - 1000 * rnd(100), 0, clock + 3_600_000])
  }
  if (rnd(2)) change.ord = pick([rnd(6), rnd(6) + 0.5, null])
  if (rnd(3)) change.unit = pick(['kg', 'lb'])
  if (!rnd(5)) change.deleted = true
  else
    change.data = kind === 'workout' || kind === 'routine' || (kind === 'weigh_in' && rnd(9)) ? { id, ...data } : data
  const without = rnd(40) ? null : pick(['opId', 'at', 'data', 'baseVersion'])
  if (without !== 'opId') sent.push(String(change.opId))
  return Object.fromEntries(Object.entries(change).filter(([key]) => key !== without)) as Partial<Change>
}

// The same for the one call: with a time that is the record's own, just after it, now, before or far ahead, and a place
// with a time of its own, or none.
function randomEdit(random: Random, times: ReadonlyMap<string, [number, number]>, n: number): Partial<RecordEdit> {
  const { rnd, pick } = random
  const { opId: _, baseVersion: __, unit: ___, ...e } = randomChange(random, new Map(), [], n)
  const [at, movedAt] = times.get(e.kind + ':' + e.id) ?? [0, 0]
  const when = (was: number) =>
    pick([was, was + 1, clock, clock, clock - 1000 * rnd(100), 0, clock + pick([9000, 3_600_000])])
  if ('at' in e) e.at = when(at)
  return rnd(3) ? { ...e, movedAt: pick([when(movedAt), null]) } : e
}

// What an assistant does to the profile it read.
function randomWrite({ rnd, pick }: Random, S: Doc, n: number): string {
  const [workouts, routines, notes] = [S.workouts, S.routines, S.exNotes] as [Item[], Item[], Doc]
  const what = pick(['edit', 'edit', 'add', 'drop', 'move', 'move', 'note', 'setting', 'unit', 'nothing'])
  const list = pick([workouts, routines])
  if (what === 'edit' && list.length)
    Object.assign(pick(list), { note: 'a' + n }, list === workouts && { entries: [lift(60 + rnd(9))] })
  else if (what === 'add') list.splice(rnd(list.length + 1), 0, { id: 'a' + rnd(12) + (list === workouts ? 'w' : 'r') })
  else if (what === 'drop') list.splice(rnd(list.length || 1), 1)
  else if (what === 'move' && list.length) list.splice(rnd(list.length), 0, ...list.splice(rnd(list.length), 1))
  else if (what === 'note') notes[pick(['bench', 'squat'])] = 'a' + n
  else if (what === 'setting') S.restSec = 60 + rnd(3)
  else if (what === 'unit') S.unit = S.unit === 'lb' ? 'kg' : 'lb'
  return what
}

// Places in the real sequence have gaps (an insert that turns into an update takes two), so a `seq` counts by its
// rank. A record's keys come back in Postgres's own order, which deepEqual does not mind.
const ranked = (r: SyncedRecord, ranks: ReadonlyMap<number, number>) => ({ ...r, seq: ranks.get(r.seq) })
const rankOf = (records: SyncedRecord[]) => new Map(records.map((r, i) => [r.seq, i]))
const plain = (x: ChangeResult) => (x.status === 'kept' ? { ...x, record: { ...x.record, seq: 0 } } : { ...x, seq: 0 })

// What the server holds, put aside in a second set of tables, and put back from there.
const TABLES = [...Object.values(TABLE_NAMES), 'core.sync_ops', 'core.server_starts']
const aside = (table: string) => 'backup.' + table.replace('.', '_')
const backUp = () =>
  db.$client.unsafe(
    'drop schema if exists backup cascade; create schema backup; ' +
      TABLES.map(t => `create table ${aside(t)} as table ${t}`).join('; ')
  )
const putBack = () =>
  db.$client.unsafe(
    `truncate ${TABLES.join(', ')}; ` + TABLES.map(t => `insert into ${t} select * from ${aside(t)}`).join('; ')
  )

async function editTimes() {
  const rows = await db.$client.unsafe<{ key: string; at: string | null; moved: string | null }[]>(
    Object.entries(TABLE_NAMES)
      .map(([kind, table]) => `select '${kind}:' || id as key, edited_at as at, moved_at as moved from ${table}`)
      .join(' union all ')
  )
  const ms = (v: string | null) => (v === null ? null : Number(v))
  return Object.fromEntries(rows.map(r => [r.key, [ms(r.at), ms(r.moved)]]))
}

async function play(seed: number) {
  const random = randomness(seed)
  const { rnd, pick } = random
  clock = START
  await db.$client.unsafe(`truncate ${TABLES.join(', ')}`)
  await noteStart(db)
  const pretend = pretendServer({ now: () => clock })
  await writeProfile(db, first(), clock)
  pretend.writeProfile(first(), clock)
  const sent: string[] = []
  const did: string[] = []
  let since = [(await changesSince(db, 0)).cursor, pretend.cursor()] as const
  // What a device could have heard so far, in the numbers of each server, and the last backup.
  const heard: [Heard, Heard][] = []
  let backup: Backup | null = null
  const agree = (real: unknown, mine: unknown) =>
    assert.deepEqual(
      mine,
      real,
      `seed ${seed}: the pretend server (actual) and the real one (expected) differ after\n${did.join('\n')}`
    )

  for (let n = 1; n <= 30; n++) {
    clock += 1000 * rnd(20) + 1 // each start has a time of its own
    const act = rnd(20)
    if (act >= 14) {
      const times = new Map([...pretend.recs].map(([key, r]) => [key, [r.at ?? 0, r.movedAt ?? 0] as [number, number]]))
      const edits = Array.from({ length: rnd(4) }, (_, i) => randomEdit(random, times, n * 10 + i))
      // An edit sent again, as after an answer that was lost.
      if (edits[0] && !rnd(3)) edits.push(edits[0])
      const [a, b] = heard.length && rnd(3) ? pick(heard) : []
      const ask = { unit: pick(['kg', 'kg', 'lb'] as const), limit: pick([1, 3, 1000]), edits }
      did.push('exchange ' + JSON.stringify({ ...ask, heard: b }))
      const [real, mine] = [
        await exchange(db, { ...ask, since: since[0], heard: a }),
        pretend.exchange({ ...ask, since: since[1], heard: b })
      ]
      since = [real.cursor, mine.cursor]
      // Places in the sequence and starts are each server's own: up to which records they are is compared.
      const [all, own] = [(await changesSince(db, 0)).records, pretend.changesSince(0).records]
      const upTo = (seq: number, of: SyncedRecord[]) => of.filter(r => r.seq <= seq).length
      const told = (x: typeof real, of: SyncedRecord[]) => ({
        ...x,
        start: null,
        cursor: upTo(x.cursor, of),
        read: upTo(x.read, of),
        putBackTo: x.putBackTo === null ? null : upTo(x.putBackTo, of),
        unit: x.unit && { ...x.unit, seq: upTo(x.unit.seq, of) }
      })
      agree(told(real, all), told(mine, own))
    } else if (act < 6) {
      const versions = new Map([...pretend.recs].map(([key, r]) => [key, r.version]))
      const batch = Array.from({ length: 1 + rnd(3) }, (_, i) => randomChange(random, versions, sent, n * 10 + i))
      did.push('push ' + JSON.stringify(batch))
      agree((await applyChanges(db, batch)).map(plain), pretend.applyChanges(batch).map(plain))
    } else if (act < 8) {
      const S = await loadProfile(db)
      const next = structuredClone(S)
      did.push('assistant: ' + randomWrite(random, next, n) + ' ' + JSON.stringify(next))
      agree((await writeDiff(db, S, next, clock)).written, pretend.writeDiff(S, next, clock))
    } else if (act === 13) {
      const [to, convert] = [pick(['kg', 'lb'] as const), rnd(3) > 0]
      const at = pick([undefined, undefined, clock - 1000 * rnd(100), clock + 3_600_000])
      did.push(`switched to ${to}${convert ? '' : ', the label only'}${at ? ' at ' + at : ''}`)
      const [real, mine] = [await switchUnit(db, to, convert, at), pretend.switchUnit(to, convert, at)]
      agree({ ...real, seq: 0 }, { ...mine, seq: 0 })
    } else if (act === 10) {
      did.push('the server starts')
      await noteStart(db)
      pretend.noteStart()
    } else if (act === 11) {
      did.push('a backup')
      await backUp()
      backup = pretend.snapshot()
    } else if (act === 12) {
      if (!backup) continue
      did.push('put back to the backup')
      await putBack()
      await noteStart(db)
      pretend.putBack(backup)
      since = [0, 0]
    } else {
      const limit = pick([1, 2, 1000])
      did.push(`pull, ${limit} at a time`)
      const [real, mine] = [await changesSince(db, since[0], limit), pretend.changesSince(since[1], limit)]
      since = [real.cursor, mine.cursor]
      agree(
        real.records.map(r => ranked(r, rankOf(real.records))),
        mine.records.map(r => ranked(r, rankOf(mine.records)))
      )
      agree(real.more, mine.more)
    }
    const [all, mine] = [(await changesSince(db, 0)).records, pretend.changesSince(0).records]
    agree(
      all.map(r => ranked(r, rankOf(all))),
      mine.map(r => ranked(r, rankOf(mine)))
    )
    // The time of its last edit decides who wins, and no answer tells it.
    agree(await editTimes(), Object.fromEntries([...pretend.recs].map(([key, r]) => [key, [r.at, r.movedAt ?? null]])))
    if (heard.length) {
      const [a, b] = pick(heard)
      const [is, says] = [await serverStart(db, a), pretend.serverStart(b)]
      // Up to where it is as the device knew it: which records those are.
      const upTo = (to: number | null, records: SyncedRecord[]) =>
        to === null ? null : records.filter(r => r.seq <= to).map(r => r.kind + ':' + r.id)
      agree(upTo(is.putBackTo, all), upTo(says.putBackTo, mine))
    }
    const last = (records: SyncedRecord[]) => records.at(-1)?.seq ?? 0
    const [start, own] = [(await serverStart(db)).start, pretend.serverStart().start]
    if (start && own)
      heard.push([
        { start, read: last(all) },
        { start: own, read: last(mine) }
      ])
  }
  agree(await loadProfile(db), pretend.profile())
}

const runs = Number(process.env.SIM_RUNS) || 25
const from = Number(process.env.SIM_FROM) || 1
test(`the pretend server answers as the real one does, in ${runs} random orders from seed ${from}`, async () => {
  for (let seed = from; seed < from + runs; seed++) await play(seed)
})
