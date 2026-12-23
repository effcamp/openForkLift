/* Per-record sync (docs/design/SYNC.md): a device sends the records it changed and asks for every record
   changed since it last asked.

   Who wins is decided here and nowhere else (`weigh`): the later edit. Every record has the time of its last edit
   (`edited_at`), and apart from it the time it was last given another place in its list (`moved_at`), so a list put in
   another order never wins over an edit of what is in it.

   - `exchange` is the whole sync in one call (#502): the records a device edited go in with their times, and all
     that was written since its cursor comes back. All of it is done or nothing.
   - `applyChanges` takes a batch of changes of an app from before that call. Each names the version of the record it
     was made on (`baseVersion`, 0 for a new record). On that version it is written, as made on top of it; on
     another it is a conflict, and `weigh` decides. A device stamps `at` on the server's clock (it corrects its own by
     the `now` of every sync answer), and an `at` in the server's future is taken as now, so a phone whose
     clock runs ahead cannot win every conflict (#92). The loser hears what the record is now. `opId` makes a retry
     harmless: a change already applied gets its first answer again and changes nothing.
     A change may say which unit its weights are in (`unit`). When the profile is in the other one by then, it
     is answered `invalid` with OTHER_UNIT and not remembered: the device pulls the switch, converts, and sends
     it anew. One that does not say (an older app) is taken to be in the profile's unit. Each record keeps the
     unit it was written in, so a device that switches knows what was written before the switch (#442).
   - `changesSince` returns every record written after a cursor (its `seq`), tombstones included,
     oldest first, and the cursor to ask from next time.
   - `noteStart` and `serverStart` tell a device that the database was put back to an earlier backup (#502).
   - `switchUnit` puts the whole profile in kg or lb, at once and for every device (#502).
   - `writeDiff` writes what changed between two copies of the profile document: how the gym API
     keeps the records in step with an API token's write.
   - `writeProfile` writes a whole profile document as records, changing only what differs.

   Two at once (#192, #426): every write holds the profile's lock until it is committed, a push for one
   change at a time, so two pushes take turns change by change. Records are then committed in the
   order of their `seq`, which is what lets a pull go on from the last one it saw without taking the
   lock. Whatever writes a record takes that lock first. */
import { randomBytes } from 'node:crypto'
import type { TransactionSql } from 'postgres'
import type { Db } from './index.ts'
import { correctDay } from '@forklift/core/reading-ids'
import { dailyModeOf } from '@forklift/core/weigh-ins'
import {
  OTHER_UNIT,
  hasPlace,
  inNewForm,
  liftColumns,
  listIds,
  namesIn,
  placeList,
  placedLists,
  splitProfile
} from './records.ts'
import { declared, isList } from '@forklift/core/synced'
import type { Kind, ProfileRecord } from './records.ts'
import { asUnit, dataIn } from './units.ts'
import type { Unit } from './units.ts'

export const TABLE_NAMES: Record<Kind, string> = {
  workout: 'gym.workouts',
  routine: 'gym.routines',
  exercise: 'gym.exercises',
  programme: 'gym.programmes',
  weigh_in: 'gym.weigh_ins',
  measurement: 'gym.measurements',
  day_form: 'gym.day_forms',
  day_note: 'core.day_notes',
  gym_card: 'gym.gym_cards',
  equipment_profile: 'gym.equipment_profiles',
  map_entry: 'gym.map_entries',
  setting: 'gym.settings'
}
export const KINDS = Object.keys(TABLE_NAMES) as Kind[]
const isKind = (k: unknown): k is Kind => typeof k === 'string' && Object.hasOwn(TABLE_NAMES, k)

// Lifted column names, as SQL columns.
const COLUMN: Record<string, string> = {
  date: 'date',
  exerciseIds: 'exercise_ids',
  weight: 'weight',
  tag: 'tag',
  map: 'map',
  key: 'key'
}

export interface Change {
  opId: string
  kind: Kind
  id: string
  /** The version the device last saw; 0 for a record it made. */
  baseVersion: number
  /** When the device made the edit (ms since the epoch). */
  at: number
  ord?: number | null
  data?: unknown
  deleted?: boolean
  /** The unit its weights are in, for it to be refused once the profile is in the other. */
  unit?: string | null
}

export interface SyncedRecord {
  kind: Kind
  id: string
  version: number
  seq: number
  ord: number | null
  deleted: boolean
  data: unknown
  /** The unit the weights in it are in; left out where that is not known. */
  unit?: string
}

export type ChangeResult =
  | { opId: string; status: 'ok'; version: number; seq: number }
  | { opId: string; status: 'kept'; record: SyncedRecord }
  | { opId: string; status: 'invalid'; error: string }

type Row = {
  id: string
  version: number
  seq: string | number
  ord: number | null
  deleted_at: Date | null
  edited_at: string | number | null
  moved_at: string | number | null
  data: unknown
  unit: string | null
}
const COLUMNS = ['id', 'version', 'seq', 'ord', 'deleted_at', 'edited_at', 'moved_at', 'data', 'unit']
const toRecord = (kind: Kind, r: Row): SyncedRecord => ({
  kind,
  id: r.id,
  version: r.version,
  seq: Number(r.seq),
  ord: r.ord,
  deleted: !!r.deleted_at,
  data: r.data,
  ...(r.unit ? { unit: r.unit } : {})
})

/** What is wrong with a change, or null. */
export function invalidChange(c: Partial<Change> | null | undefined): string | null {
  if (!c || typeof c !== 'object') return 'not a change'
  if (typeof c.opId !== 'string' || !c.opId || c.opId.length > 100) return 'opId required'
  if (!Number.isInteger(c.baseVersion) || (c.baseVersion as number) < 0) return 'baseVersion required'
  if (typeof c.at !== 'number' || !Number.isFinite(c.at)) return 'at required'
  return invalidRecord(c)
}
/** The kinds that say in their data which record they are. */
const NAMED = new Set<Kind>(['weigh_in', 'measurement'])
function invalidRecord(r: Partial<RecordEdit> | null | undefined): string | null {
  if (!r || typeof r !== 'object') return 'not a record'
  if (!isKind(r.kind)) return 'unknown kind'
  if (typeof r.id !== 'string' || !r.id || r.id.length > 300) return 'id required'
  if (r.id.includes('\u0000')) return 'an id cannot hold a NUL'
  if (r.kind === 'map_entry' && !r.id.includes(':')) return 'a map entry id is <map>:<key>'
  if (!r.deleted && !('data' in r)) return 'data or deleted required'
  // One from before weigh-ins and measurements had an id of their own, which would be a second one of its day.
  if (!r.deleted && NAMED.has(r.kind)) {
    const { id, d } = (r.data ?? {}) as { id?: unknown; d?: unknown }
    if (id !== r.id) return 'it does not say its id'
    if (typeof d !== 'string') return 'it does not say its day'
  }
  return null
}

type AnySql = Db['$client'] | TransactionSql
const readRow = async (sql: AnySql, kind: Kind, id: string): Promise<Row | null> =>
  (await sql<Row[]>`select ${sql(COLUMNS)} from ${sql(TABLE_NAMES[kind])} where id = ${id} for update`)[0] ?? null
const readRows = (sql: AnySql, kind: Kind): Promise<Row[]> =>
  sql<Row[]>`select ${sql(COLUMNS)} from ${sql(TABLE_NAMES[kind])}`

/** What a record is to hold; `ord` left out: the place it has. */
type Contents = Pick<Change, 'kind' | 'id' | 'ord' | 'data' | 'deleted' | 'unit'>
/** When it was last edited, and last given another place. */
interface Times {
  at: number | null
  movedAt: number | null
}
const ms = (v: string | number | null | undefined): number | null => (v == null ? null : Number(v))
const timesOf = (cur: Row | null): Times => ({ at: ms(cur?.edited_at), movedAt: ms(cur?.moved_at) })

/** One row written: the next version and the next place in the sequence; the lifted columns follow the data (left
    as they were for a deletion, but for a map entry's, which are its id). */
async function write(sql: AnySql, c: Contents, cur: Row | null, { at, movedAt }: Times): Promise<Row> {
  const deleted = !!c.deleted
  // A deleted record stays as it was, in the unit it was in.
  const { data = null, unit = null } = (deleted ? cur : c) ?? {}
  // A map entry's columns come from its id and may not be null, which Postgres checks on the row to
  // insert even when the record is there and only updated: a deletion needs them too.
  const lifted = deleted && c.kind !== 'map_entry' ? {} : liftColumns(c.kind, c.id, data)
  const cols: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(lifted)) cols[COLUMN[k]!] = v
  // Drizzle sets the shared client to pass JSON and dates through as they are, so they go as text.
  const now = new Date().toISOString()
  const row = {
    id: c.id,
    version: (cur?.version || 0) + 1,
    ord: c.ord !== undefined ? c.ord : (cur?.ord ?? null),
    edited_at: at,
    moved_at: movedAt,
    deleted_at: deleted ? now : null,
    data: data === null ? null : JSON.stringify(data),
    unit,
    updated_at: now,
    ...cols
  }
  const [out] = await sql<[Row]>`
    insert into ${sql(TABLE_NAMES[c.kind])} ${sql(row)}
    on conflict (id) do update set ${sql(
      row,
      Object.keys(row).filter(k => k !== 'id')
    )}, seq = nextval('core.change_seq')
    returning ${sql(COLUMNS)}`
  return out
}

/** Who wins: the later edit. The same time is the same edit, sent twice. A record that never had one (the import)
    loses to any. */
const isLater = (at: number | null, than: number | null) => (at ?? 0) > (than ?? 0)
/** The time of an edit made on the version that is there: later than that one's, also by a clock that is behind. */
const onTop = (at: number, was: number | null) => Math.max(at, (was ?? 0) + 1)
/** The times of a record that was edited at `at`, or given another place, or both, as it was there. */
const timesOnTop = (was: Times, at: number, { edited, moved }: { edited: boolean; moved: boolean }): Times => ({
  at: edited ? onTop(at, was.at) : was.at,
  movedAt: moved ? onTop(at, was.movedAt) : was.movedAt
})

/** An edit as it is weighed: the record as it left it, when it was made, and when the place it gives was given. */
type Weighed = Contents & { at: number; movedAt: number | null }

/** Whether what stays of a record is what the edit says: what it holds unless that was `edited`, its place unless `moved`. */
function agrees(cur: Row, c: Weighed, { edited, moved }: { edited: boolean; moved: boolean }): boolean {
  const was = timesOf(cur)
  const sameTime = (a: number | null, b: number | null) => (a ?? 0) === (b ?? 0)
  const contents = edited || (sameTime(c.at, was.at) && sameContents(cur, c))
  return contents && (moved || c.ord === undefined || (sameTime(c.movedAt, was.movedAt) && cur.ord === c.ord))
}

/** Writes of an edit what is later than what is there: what is in the record, and its place, each by its own time.
    `row` is the record from then on, and `lost` whether that is anything but the edit as it was sent. */
async function weigh(sql: AnySql, c: Weighed, cur: Row | null): Promise<{ row: Row; written: boolean; lost: boolean }> {
  const was = timesOf(cur)
  const edited = !cur || isLater(c.at, was.at)
  const moved = c.ord !== undefined && (!cur || isLater(c.movedAt, was.movedAt))
  const lost = !!cur && !agrees(cur, c, { edited, moved })
  if (cur && !edited && !moved) return { row: cur, written: false, lost }
  if (cur?.deleted_at && c.deleted && !moved) {
    // Deleted already: only when that was last done changes. An edit made before it does not bring it back. The devices
    // hear of the time, or an edit of one with a slow clock could be earlier than what it was made on.
    const [row] = await sql<[Row]>`
      update ${sql(TABLE_NAMES[c.kind])} set edited_at = ${c.at}, seq = nextval('core.change_seq') where id = ${c.id}
      returning ${sql(COLUMNS)}`
    return { row, written: true, lost }
  }
  const is = edited || !cur ? c : { data: cur.data, deleted: !!cur.deleted_at, unit: cur.unit }
  const row = await write(
    sql,
    { kind: c.kind, id: c.id, data: is.data, deleted: is.deleted, unit: is.unit, ord: moved ? c.ord : undefined },
    cur,
    { at: edited ? c.at : was.at, movedAt: moved ? c.movedAt : was.movedAt }
  )
  return { row, written: true, lost }
}

/** Waits for every write of records under way, and keeps new ones out until the transaction ends. A
    statement of its own, so that the one after it sees what was committed meanwhile. */
export const lockProfile = (sql: TransactionSql) => sql`select pg_advisory_xact_lock(hashtext('forklift.gym.profile'))`

/** The unit the profile is in, null when it says none. */
async function profileUnit(sql: TransactionSql): Promise<string | null> {
  const [is] = await sql<
    { unit: string | null }[]
  >`select data #>> '{}' as unit from gym.settings where id = 'unit' and deleted_at is null`
  return is?.unit ?? null
}
/** Every record is in this unit now without its numbers changing: "Keep the numbers, change the label". */
async function relabel(sql: TransactionSql, unit: string | null): Promise<void> {
  for (const kind of KINDS)
    await sql`update ${sql(TABLE_NAMES[kind])} set unit = ${unit} where unit is distinct from ${unit}`
}

type KindRow = Row & { kind: Kind }
/** Every record that is not deleted, in the order they were written. */
async function liveRows(sql: TransactionSql): Promise<KindRow[]> {
  const rows: KindRow[] = []
  for (const kind of KINDS) for (const r of await readRows(sql, kind)) if (!r.deleted_at) rows.push({ ...r, kind })
  return rows.toSorted((a, b) => Number(a.seq) - Number(b.seq))
}
/** A record that is not in the profile's unit is told converted (`timedRecords`: `told`). When the switch it waited for
    comes, or is turned back, it is told as it stands from then on: another number, and nothing was written. So it gets
    a new place in the sequence, for the devices to hear of it. */
async function tellAgain(sql: TransactionSql, told: Map<KindRow, unknown>): Promise<void> {
  const others = [...told].filter(([r, data]) => !same(r.data, data))
  await Promise.all(
    others.map(([r]) => sql`update ${sql(TABLE_NAMES[r.kind])} set seq = nextval('core.change_seq') where id = ${r.id}`)
  )
}

/** The unit the profile is in, and the last switch to it. */
export interface UnitSwitch {
  unit: Unit
  /** Whether that switch converted the numbers; false when it changed only the label. When two devices made the
      same one, whether either did. True when there was none: a copy in the other unit was never relabelled. */
  convert: boolean
  /** The place of the `unit` record: a device that has read up to there has heard of the switch. An app that says the
      same unit again moves it, so what a device has to convert goes by the unit its copy is in. 0 when the profile
      never said one. */
  seq: number
  /** When it was switched (ms), as the time of an edit. */
  at: number
}
async function lastSwitch(sql: Db['$client'] | TransactionSql): Promise<UnitSwitch> {
  const rows = await sql<{ id: string; seq: string; data: unknown; edited_at: string | null }[]>`
    select id, seq, data, edited_at from gym.settings where id in ('unit', 'unitSet') and deleted_at is null`
  const [unit, set] = ['unit', 'unitSet'].map(id => rows.find(r => r.id === id))
  const { convert } = (set ? (set.data ?? {}) : { convert: true }) as { convert?: boolean }
  return {
    unit: asUnit(unit?.data),
    convert: !!convert,
    seq: Number(unit?.seq ?? 0),
    at: Number(unit?.edited_at ?? 0)
  }
}
export const unitSwitch = (db: Db): Promise<UnitSwitch> => lastSwitch(db.$client)

/** Puts the profile in `to`: every number converted, or with `convert` false all of them left as they are under the
    new label. All of it or nothing, and nothing when it is in that unit already, so a device that got no answer asks
    again without harm. The devices hear of it in their next pull, as of a switch an app made by itself: first the two
    settings (`unit`, and `unitSet` with when and how), then each record whose numbers are others now.
    `madeAt`: a switch made before, which the server lost when it was put back to a backup. It is made again unless a
    later one is there; in that unit already, the profile only takes the time of it, so that no other device makes an
    older one again. */
export async function switchUnit(db: Db, to: Unit, convert: boolean, madeAt?: number): Promise<UnitSwitch> {
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    const is = asUnit(await profileUnit(sql))
    const last = await lastSwitch(sql)
    if (madeAt === undefined ? is === to : !isLater(madeAt, last.at)) return last
    const rows: (Row & { kind: Kind })[] = []
    for (const kind of KINDS) for (const r of await readRows(sql, kind)) rows.push({ ...r, kind })
    const now = Math.min(madeAt ?? Infinity, Date.now())
    const set = async (id: string, data: unknown) => {
      const cur = rows.find(r => r.kind === 'setting' && r.id === id) ?? null
      const was = timesOf(cur)
      await write(sql, { kind: 'setting', id, data, unit: to }, cur, { ...was, at: onTop(now, was.at) })
    }
    await set('unit', to)
    // Later than the switch before it, also when that was made on a clock running ahead: the later one counts.
    const before = rows.find(r => r.kind === 'setting' && r.id === 'unitSet')?.data as
      | { at?: number }
      | null
      | undefined
    await set('unitSet', { at: Math.max(now, (Number(before?.at) || 0) + 1), convert })
    // An app that switched by itself may not have converted all of it yet. With only the label to change, what is
    // still in the other unit comes over to this one first.
    const live = rows.filter(r => !r.deleted_at).toSorted((a, b) => Number(a.seq) - Number(b.seq))
    const unit = convert ? to : is
    // Converting is no edit: the record keeps its times, and an edit still on its way, or one from before the server
    // was put back to a backup, is weighed by those.
    const turned = [...dataIn(live, unit, is)]
    await Promise.all(
      turned
        .filter(([r, data]) => !same(r.data, data))
        .map(([r, data]) =>
          write(sql, { kind: r.kind, id: r.id, unit, data, deleted: data === undefined }, r, timesOf(r))
        )
    )
    // One without a weight in it is the same in both, and only says the new one: nothing to send to anybody.
    for (const kind of KINDS) {
      const ids = turned.filter(([r, data]) => r.kind === kind && same(r.data, data)).map(([r]) => r.id)
      if (ids.length) await sql`update ${sql(TABLE_NAMES[kind])} set unit = ${unit} where id = any(${ids})`
    }
    if (!convert) await relabel(sql, to)
    else if (is !== to) await tellAgain(sql, dataIn(live, is, is))
    return lastSwitch(sql)
  })
}

const relabels = (c: Change) =>
  c.kind === 'setting' && c.id === 'unitSet' && (c.data as { convert?: boolean } | null)?.convert === false

/** `unitSet` sent for a switch that had been made already, as by a device that switched on its own meanwhile (the one
    that is there says the unit the profile is still in): of the two, one that converted counts. Its numbers are the
    ones here, and a device that hears only now has to do the same. */
function sameSwitch(c: Change, cur: Row | null, unit: string | null): Change {
  const again = c.kind === 'setting' && c.id === 'unitSet' && !c.deleted && cur && !cur.deleted_at && cur.unit === unit
  const { convert } = (again ? (cur.data ?? {}) : {}) as { convert?: boolean }
  return convert ? { ...c, data: { ...(c.data as object), convert } } : c
}

/** When a change of an app that sends versions was made, as `weigh` takes it. It sends the whole record also when that was
    only given another place: with what is there already in it, that is what it is. Made on the version that is there,
    it is later than that. */
function timesIn(c: Change, cur: Row): { at: number; movedAt: number | null } {
  const was = timesOf(cur)
  const made = (last: number | null) => (cur.version === c.baseVersion ? onTop(c.at, last) : c.at)
  const moved = c.ord !== undefined && c.ord !== cur.ord
  const edited = !moved || !sameContents(cur, c)
  return { at: edited ? made(was.at) : (was.at ?? 0), movedAt: moved ? made(was.movedAt) : was.movedAt }
}

/** Writes a change to a profile in `unit`, or what of it is later than what is there. */
async function applyChange(sql: TransactionSql, unit: string | null, sent: Change): Promise<ChangeResult> {
  const { opId, kind, id } = sent
  const cur = await readRow(sql, kind, id)
  const c = { ...sameSwitch(sent, cur, unit), unit: sent.unit ?? unit }
  // Not an edit (at 0): converted to the other unit, or placed anew only because the place was taken.
  const noEdit = !!cur && c.at === 0 && cur.version === c.baseVersion && !(c.deleted && cur.deleted_at)
  const { row, written, lost } = noEdit
    ? { row: await write(sql, c, cur, timesOf(cur)), written: true, lost: false }
    : await weigh(sql, { ...c, ...(cur ? timesIn(c, cur) : { movedAt: c.ord === undefined ? null : c.at }) }, cur)
  if (written && relabels(c)) {
    await tellAgain(sql, dataIn(await liveRows(sql), asUnit(unit), asUnit(unit)))
    await relabel(sql, unit)
  }
  if (written && kind === 'setting' && id === 'unit') {
    const [was, is] = [asUnit(unit), asUnit(await profileUnit(sql))]
    if (was !== is) await tellAgain(sql, dataIn(await liveRows(sql), was, was))
  }
  // Also when only a part of it was the later one: the app takes the record as it is now.
  if (lost || !written) return { opId, status: 'kept', record: toRecord(kind, row) }
  return { opId, status: 'ok', version: row.version, seq: Number(row.seq) }
}

/** Applies a batch of changes in order, each in its own transaction. */
export async function applyChanges(db: Db, changes: Partial<Change>[]): Promise<ChangeResult[]> {
  const out: ChangeResult[] = []
  for (const raw of changes) {
    const error = invalidChange(raw)
    if (error) {
      out.push({ opId: String(raw?.opId ?? ''), status: 'invalid', error })
      continue
    }
    // An edit cannot have been made after it arrived: a clock running ahead is taken as now.
    const c = { ...(raw as Change), at: Math.min((raw as Change).at, Date.now()) }
    // An app that has not updated yet may send a record in the form of before.
    if (!c.deleted) c.data = inNewForm(c.kind, c.data)
    const result = await db.$client.begin(async sql => {
      // Whatever else is being written goes first: the same change sent twice, whose answer is then
      // found below, and a new record made on another device, which could not be seen here before it
      // was committed and would be written over, a later edit or not.
      await lockProfile(sql)
      const seen = await sql<{ result: ChangeResult }[]>`select result from core.sync_ops where op_id = ${c.opId}`
      if (seen.length) return seen[0]!.result
      const unit = await profileUnit(sql)
      if (c.unit && unit && c.unit !== unit) return { opId: c.opId, status: 'invalid', error: OTHER_UNIT }
      const r = await applyChange(sql, unit, c)
      await sql`insert into core.sync_ops ${sql({ op_id: c.opId, result: JSON.stringify(r) })}`
      return r
    })
    out.push(result as ChangeResult)
  }
  return out
}

/** Every record written after `since`, oldest first, at most `limit`; `cursor` is where to ask
    from next, and `more` says whether there is more past it. One statement, so it sees the writes up
    to a moment, and none is committed later with a `seq` before theirs (lockProfile). */
export async function changesSince(
  db: Db,
  since: number,
  limit = 1000
): Promise<{ records: SyncedRecord[]; cursor: number; more: boolean }> {
  const { rows, cursor, more } = await pageSince(db.$client, since, limit)
  return { records: rows.map(r => toRecord(r.kind, r)), cursor, more }
}
async function pageSince(sql: AnySql, since: number, limit: number) {
  const parts = KINDS.map(
    k => sql`select ${k}::text as kind, ${sql(COLUMNS)} from ${sql(TABLE_NAMES[k])} where seq > ${since}`
  )
  const union = parts.reduce((a, b) => sql`${a} union all ${b}`)
  const all: (Row & { kind: Kind })[] = await sql`select * from (${union}) all_records order by seq limit ${limit + 1}`
  const rows = all.slice(0, limit)
  return { rows, cursor: rows.length ? Number(rows[rows.length - 1]!.seq) : since, more: all.length > limit }
}

/** A record as a device edited it, for `exchange`: always the whole of it as the device has it, with the time of its
    last edit and of when it was last given its place. What the server has already at that time is not written. */
export interface RecordEdit {
  kind: Kind
  id: string
  /** The time of its last edit, on the server's clock (ms); a deletion is one. */
  at: number
  data?: unknown
  deleted?: boolean
  /** Its place in the list, for a kind that is one, and when it was given that; null for never since that is kept. */
  ord?: number | null
  movedAt?: number | null
}
/** A record as `exchange` answers it: as the device sends one. The weights in it are in the profile's unit. */
export type TimedRecord = Required<RecordEdit>

export interface Exchange {
  /** The unit of the device's copy. While the profile is in the other one, nothing is written. */
  unit: Unit
  /** The cursor of the last answer; 0 for everything. */
  since: number
  limit?: number
  edits: Partial<RecordEdit>[]
  heard?: Heard
}
export interface Exchanged {
  /** What was written since the cursor, oldest first and a page at a time, without the edits just sent; and always
      each record that was sent and is something else here. */
  records: TimedRecord[]
  cursor: number
  more: boolean
  /** How many of the edits were written, for a device that sends all it has after a `putBackTo`. */
  written: number
  /** The edits that were not even weighed, and why: `AHEAD`, or what is wrong with it. */
  refused: { kind: string; id: string; error: string }[]
  /** The profile's, and how it came to be in it. Null while there is no profile. */
  unit: UnitSwitch | null
  /** What to say as `heard` the next time. */
  start: string | null
  read: number
  /** The server was put back to an earlier backup since what the device heard: up to here its records are as the device
      knew them. `records` start from the first one then. */
  putBackTo: number | null
}

/** Why an edit is refused whose time is later than the server's now. */
export const AHEAD = 'the time of the edit is ahead of the server'
/** How far ahead a time may be: a device knows the server's clock only so well. */
const AHEAD_MS = 10_000
const isTime = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0

/** What is wrong with an edit, or null. The unit and how it was switched are no edits: all the weights go with them. */
export function invalidEdit(e: Partial<RecordEdit> | null | undefined): string | null {
  const error = invalidRecord(e)
  if (error || !e) return error
  if (!isTime(e.at)) return 'at required'
  if (e.deleted != null && typeof e.deleted !== 'boolean') return 'deleted must be true or false'
  if (e.ord != null && !Number.isFinite(e.ord)) return 'ord must be a number'
  if (e.movedAt != null && !isTime(e.movedAt)) return 'movedAt must be a time'
  if (e.kind === 'setting' && (e.id === 'unit' || e.id === 'unitSet')) return 'the unit is switched with switchUnit'
  return null
}

/** What a refused edit says it is, whatever was sent. */
export function nameOf(e: unknown): { kind: string; id: string } {
  const { kind, id } = (e ?? {}) as Record<string, unknown>
  return { kind: typeof kind === 'string' ? kind : '', id: typeof id === 'string' ? id : '' }
}
const recordKey = (r: { kind: string; id: string }) => r.kind + '\u0000' + r.id

/** The whole sync of a device in one call (#502, docs/design/SYNC.md): writes its edits, and answers all that was written
    since its cursor. One transaction under the profile's lock, so all of it is done or nothing. Sent again after
    an answer that was lost, it writes nothing a second time. */
export async function exchange(db: Db, asked: Exchange): Promise<Exchanged> {
  const { heard, limit = 1000, edits } = asked
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    const { start, putBackTo } = await startSince(sql, heard)
    const putBack = putBackTo !== null
    const refused: Exchanged['refused'] = []
    /** The records written here, and whether each is something else now than what was sent. */
    const sent = new Map<string, { row: Row & { kind: Kind }; lost: boolean }>()
    let written = 0
    // A profile that says no unit: one with records is in kg, and a new one in that of the device that fills it.
    const said = await profileUnit(sql)
    if (asUnit(said ?? ((await hasRecords(sql)) ? 'kg' : asked.unit)) === asked.unit)
      for (const e of edits) {
        const done = await takeEdit(sql, e, asked.unit, said !== null)
        if (typeof done === 'string') {
          refused.push({ ...nameOf(e), error: done })
          continue
        }
        if (done.written) written++
        sent.set(recordKey(done.row), done)
      }

    const since = putBack ? 0 : asked.since
    const { rows, cursor, more } = await pageSince(sql, since, limit)
    const kept = [...sent.values()].filter(s => s.lost).map(s => s.row)
    // What the device just sent it has: a record as this call left it is not said back.
    const news = rows.filter(r => sent.get(recordKey(r))?.row.seq !== r.seq)
    const unit = (await profileUnit(sql)) !== null || (await hasRecords(sql)) ? await lastSwitch(sql) : null
    return {
      records: await timedRecords(sql, [...news, ...kept], unit?.unit ?? 'kg'),
      cursor,
      more,
      written,
      refused,
      unit,
      start,
      // The last switch counts as read too: it is told here, also while its record is still pages away. So does all there is
      // while more is to come: what was edited since the page it was on is not in this one.
      read: Math.max(
        more ? await lastSeq(sql) : 0,
        putBack ? 0 : (heard?.read ?? 0),
        cursor,
        unit?.seq ?? 0,
        ...[...sent.values()].map(s => Number(s.row.seq))
      ),
      putBackTo
    }
  })
}

/** Weighs one edit and writes what counts of it, or says why it cannot be. */
async function takeEdit(sql: TransactionSql, e: Partial<RecordEdit>, unit: Unit, said: boolean) {
  const error = invalidEdit(e)
  if (error) return error
  const { kind, id, at, deleted, ord, movedAt } = e as RecordEdit
  try {
    return await sql.savepoint(async s => {
      const cur = await readRow(s, kind, id)
      const was = timesOf(cur)
      // A clock running ahead is told so, and nothing is made of its time here: the edit has to keep the one it is known
      // by. On a record that is itself ahead (the server's clock was put right) an edit has to be later than that.
      if (Math.max(at, movedAt ?? 0) > Math.max(Date.now(), was.at ?? 0, was.movedAt ?? 0) + AHEAD_MS) return AHEAD
      if (!said) await sayUnit(s, unit)
      const data = deleted ? undefined : inNewForm(kind, e.data)
      const c = { kind, id, at, data, deleted: !!deleted, unit, ord: ord ?? undefined, movedAt: movedAt ?? null }
      const { row, ...how } = await weigh(s, c, cur)
      return { ...how, row: { ...row, kind } }
    })
  } catch (err) {
    // Data Postgres cannot hold (a NUL in a text, a day that does not exist, 54: too much of it): only this record is the
    // worse for it.
    if (/^(22|54)/.test(String((err as { code?: unknown })?.code))) return 'data that cannot be kept'
    throw err
  }
}

const hasRecords = async (sql: TransactionSql) => (await pageSince(sql, 0, 1)).rows.length > 0
/** Before the first records of a profile are written, it says which unit it is in: the device's. One that has records and
    says none is in kg. */
async function sayUnit(sql: TransactionSql, own: Unit): Promise<void> {
  if ((await profileUnit(sql)) !== null) return
  const cur = await readRow(sql, 'setting', 'unit')
  const was = timesOf(cur)
  // Nobody chose the kg of a profile that said none: at no time, so that a switch a device remembers is later.
  const at = (await hasRecords(sql)) ? 0 : Date.now()
  await write(sql, { kind: 'setting', id: 'unit', data: own, unit: own }, cur, { ...was, at: onTop(at, was.at) })
}

/** The records as they are told, all in `unit`: one an older app left in the other is converted for it. */
async function timedRecords(sql: TransactionSql, rows: (Row & { kind: Kind })[], unit: Unit): Promise<TimedRecord[]> {
  const odd = rows.filter(r => !r.deleted_at && r.unit && asUnit(r.unit) !== unit)
  const beside: typeof rows = []
  // What the conversion of a record reads of the others (units.ts).
  if (odd.length)
    for (const kind of ['map_entry', 'setting', 'exercise'] as const)
      for (const r of await readRows(sql, kind)) if (!r.deleted_at) beside.push({ ...r, kind })
  const turned = dataIn([...odd, ...beside], unit, unit)
  return rows.map(r => {
    const data = turned.has(r) ? turned.get(r) : r.data
    const deleted = !!r.deleted_at || data === undefined
    const { at, movedAt } = timesOf(r)
    return { kind: r.kind, id: r.id, at: at ?? 0, deleted, data: deleted ? null : data, ord: r.ord, movedAt }
  })
}

async function readCursor(sql: Db['$client'] | TransactionSql): Promise<number> {
  const [r] = await sql<{ v: string | null }[]>`select last_value as v from core.change_seq where is_called`
  return r?.v != null ? Number(r.v) : 0
}

/** The newest place in the sequence: a device that has everything asks from here. */
export const currentCursor = (db: Db): Promise<number> => readCursor(db.$client)

/** The same with no write under way, as the revision of a profile read after it: the sequence moves
    before the write that moved it commits, so `currentCursor` can name a change that a read of the
    profile does not find yet, and a write made on that read would undo it. */
export async function settledCursor(db: Db): Promise<number> {
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    return readCursor(sql)
  })
}

/** Notes that the server starts, and how far its records go. Once the database is up to date and before this process
    writes any: with the profile's lock held, so that no other process writes one between the look and the note.
    What the records themselves say, and not the sequence: a dump can hold a later place of that than of them. */
export async function noteStart(db: Db): Promise<void> {
  await db.$client.begin(async sql => {
    await lockProfile(sql)
    await noteStartIn(sql)
  })
}
/** The same under the lock that is held, as before anything that gives records a new place in the sequence. */
export async function noteStartIn(sql: TransactionSql): Promise<void> {
  const id = `${Date.now()}-${randomBytes(6).toString('hex')}`
  await sql`insert into core.server_starts (id, cursor) values (${id}, ${await lastSeq(sql)})`
}

/** How far the records go. */
async function lastSeq(sql: TransactionSql): Promise<number> {
  const last = KINDS.map(k => sql`select max(seq) as seq from ${sql(TABLE_NAMES[k])}`).reduce(
    (a, b) => sql`${a} union all ${b}`
  )
  const [r] = await sql<{ seq: string }[]>`select coalesce(max(seq), 0) as seq from (${last}) lasts`
  return Number(r?.seq ?? 0)
}

/** What a device last heard: the server's start, and the highest `seq` it has seen of that server. */
export interface Heard {
  start: string
  read: number
}

/** The server's last start, for the device to remember; and when the database was put back since what the device
    heard, how far the records were left as the device knew them (`putBackTo`, else null). It was put back when that
    start is missing, or when a later one began before what the device has read. Asked after the records of
    the same answer are read or written: a start noted in between is then one the device hears of, and not one that
    seems to have begun too early. */
export const serverStart = (db: Db, heard?: Heard) => startSince(db.$client, heard)
async function startSince(
  sql: Db['$client'] | TransactionSql,
  heard?: Heard
): Promise<{ start: string | null; putBackTo: number | null }> {
  const after = heard?.start ?? ''
  const [r] = await sql<{ start: string | null; there: boolean | null; began: string | null }[]>`
    select max(id collate "C") as start, bool_or(id = ${after}) as there,
      min(cursor) filter (where id collate "C" > ${after}) as began
    from core.server_starts`
  const start = r?.start ?? null
  if (!heard) return { start, putBackTo: null }
  const began = Number(r?.began ?? 0)
  const lost = !r?.there || (r.began !== null && began < heard.read)
  return { start, putBackTo: lost ? began : null }
}

/** The profile was written since the revision a writer read it at: nothing of its write was saved. */
export class RevisionMoved extends Error {
  constructor() {
    super('the profile was written since the revision this write was made on')
    this.name = 'RevisionMoved'
  }
}

// Postgres keeps jsonb keys in its own order, so two copies are compared with their keys sorted.
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical((v as Record<string, unknown>)[k])])
        )
      : v
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

/** Whether a record holds this already: the same data, and not in another unit. */
const holds = (r: Row, is: { data?: unknown; unit?: string | null }) =>
  same(r.data, is.data ?? null) && (!r.unit || !is.unit || r.unit === is.unit)
/** Whether a record is what an edit left, but for its place. */
const sameContents = (r: Row, c: Contents) => (c.deleted ? !!r.deleted_at : !r.deleted_at && holds(r, c))

/** The document as records, also one an older app wrote. */
export const recordsOf = (S: Record<string, unknown>): ProfileRecord[] =>
  splitProfile(S).map(r => ({ ...r, data: inNewForm(r.kind, r.data) }))

const unitOf = (S: Record<string, unknown>) => (typeof S.unit === 'string' ? S.unit : null)

/** Writes the document `S` as records, edited at `at`: a record that differs is rewritten, one the
    document no longer has is deleted, the rest stay as they are. Returns how many were written. */
export async function writeProfile(db: Db, S: Record<string, unknown>, at = Date.now()): Promise<number> {
  const want = new Map(recordsOf(S).map(r => [r.kind + '\u0000' + r.id, r]))
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    let n = 0
    for (const kind of KINDS) {
      const rows = await readRows(sql, kind)
      const have = new Map(rows.map(r => [r.id, r]))
      for (const r of rows) {
        if (r.deleted_at || want.has(kind + '\u0000' + r.id)) continue
        const was = timesOf(r)
        await write(sql, { kind, id: r.id, deleted: true }, r, { ...was, at: onTop(at, was.at) })
        n++
      }
      for (const [key, rec] of want) {
        if (rec.kind !== kind) continue
        const cur = have.get(rec.id) || null
        if (cur && !cur.deleted_at && same(cur.data, rec.data ?? null) && (cur.ord ?? null) === rec.ord) continue
        const is = { kind, id: rec.id, ord: rec.ord, data: rec.data, unit: unitOf(S) }
        const was = timesOf(cur)
        const edited = !cur || !sameContents(cur, is)
        const moved = rec.ord !== null && rec.ord !== cur?.ord
        await write(sql, is, cur, timesOnTop(was, at, { edited, moved }))
        n++
        want.delete(key)
      }
    }
    await relabel(sql, unitOf(S))
    return n
  })
}

/** Whether an item stands where it stood: the same item before it, or after it, as in the
    document it was in (`was`). */
function notMoved(ids: string[], was: string[]): (id: string) => boolean {
  const oldIdx = new Map<string, number>()
  was.forEach((id, i) => oldIdx.set(id, i))
  const idx = new Map(ids.map((id, i) => [id, i]))
  return (id: string) => {
    const i = idx.get(id)!,
      j = oldIdx.get(id)
    if (j === undefined) return false
    const pred = i === 0 ? j === 0 : oldIdx.get(ids[i - 1]!) === j - 1
    const succ = i === ids.length - 1 ? j === was.length - 1 : oldIdx.get(ids[i + 1]!) === j + 1
    return pred || succ
  }
}

/** Writes one record of the new document unless it is what the writer saw (`prev`) and keeps its
    place, or what the table already holds. What only got another place was not edited, and keeps the time of its
    last edit. Returns whether it wrote. */
async function writeChanged(
  sql: TransactionSql,
  r: ProfileRecord,
  prev: ProfileRecord | undefined,
  place: number | undefined,
  { at, unit }: { at: number; unit: string | null }
): Promise<boolean> {
  const left = !!prev && same(prev.data, r.data)
  if (left && place === undefined) return false
  const cur = await readRow(sql, r.kind, r.id)
  // Deleted meanwhile: giving it another place does not bring it back.
  if (left && cur?.deleted_at) return false
  const ord = place !== undefined ? place : hasPlace(r) ? (cur?.ord ?? r.ord) : null
  const live = cur && !cur.deleted_at ? cur : null
  // What the writer left as it was stays so, in the unit it is in: they may have read it converted (loadProfile).
  const is = left && live ? { data: live.data, unit: live.unit } : { data: r.data, unit }
  const edited = !live || !holds(live, is)
  if (!edited && live.ord === ord) return false
  const times = timesOnTop(timesOf(cur), at, { edited, moved: place !== undefined && place !== live?.ord })
  await write(sql, { kind: r.kind, id: r.id, ord, ...is }, cur, times)
  return true
}

/** A writer that knows a day of weigh-ins by its weight alone, and changed that: it is the reading the day's weight comes
    from that they corrected. */
export function withDayEdits(before: Record<string, unknown>, after: Record<string, unknown>, at: number) {
  type Day = { d?: unknown; w?: unknown; ins?: unknown; src?: unknown } | null
  const daysOf = (S: Record<string, unknown>) => (Array.isArray(S.bodyweight) ? (S.bodyweight as Day[]) : [])
  const was = new Map(daysOf(before).map(day => [day?.d, day]))
  const mode = dailyModeOf(after)
  const days = daysOf(after).map(day => {
    const old = was.get(day?.d)
    if (!day || !Array.isArray(old?.ins) || !(Number(day.w) > 0)) return day
    // With no readings at all it says the weight of the day, and nothing of what else was there.
    const isBare = day.ins === undefined && !(day as { id?: unknown }).id
    if (!isBare && (day.w === old.w || !same(day.ins, old.ins))) return day
    const ins = old.ins as Record<string, unknown>[]
    return { ...day, ins: day.w === old.w ? ins : correctDay(ins, Number(day.w), { mode, t: at }) }
  })
  return days.some((day, i) => day !== daysOf(after)[i]) ? { ...after, bodyweight: days } : after
}

/** Writes what a writer of the document changed: the records that differ between `before` (the
    document as it was) and `after`, edited at `at`. Only those: a record a device wrote meanwhile
    and the writer never saw stays as it is. A list item that moved, or is new, takes a place
    between its neighbours' places in the records. Returns how many were written, and the profile's
    revision right after (`rev`), before anyone else could write. With `baseRev`, the `settledCursor`
    that `before` was read at, it throws RevisionMoved if anything was written since. */
export async function writeDiff(
  db: Db,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  at = Date.now(),
  baseRev?: number
): Promise<{ written: number; rev: number }> {
  const old = new Map(recordsOf(before).map(r => [r.kind + '\u0000' + r.id, r]))
  const now = recordsOf(withDayEdits(before, after, at))
  const nowKeys = new Set(now.map(r => r.kind + '\u0000' + r.id))
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    if (baseRev !== undefined && (await readCursor(sql)) !== baseRev) throw new RevisionMoved()
    // The places the records have for every list, so a moved or new item lands between its neighbours.
    const places = new Map<string, number>()
    for (const field of placedLists()) {
      const list = Array.isArray(after[field]) ? (after[field] as unknown[]) : []
      if (!list.length) continue
      const d = declared(field)
      const { kind } = namesIn(field, isList(d) ? d : undefined)
      const rows = await sql<
        { id: string; ord: number | null }[]
      >`select id, ord from ${sql(TABLE_NAMES[kind])} where deleted_at is null`
      const have = new Map(rows.map(r => [r.id, r.ord]))
      const ids = listIds(field, list)
      // An item the writer did not move keeps its place; one it moved is placed again.
      const stay = notMoved(ids, Array.isArray(before[field]) ? listIds(field, before[field] as unknown[]) : [])
      for (const [id, ord] of placeList(ids, id => (stay(id) ? have.get(id) : undefined)))
        places.set(kind + '\u0000' + id, ord)
    }
    let n = 0
    const unit = unitOf(after)
    for (const r of now) {
      const prev = old.get(r.kind + '\u0000' + r.id)
      const place = places.get(r.kind + '\u0000' + r.id)
      if (await writeChanged(sql, r, prev, place, { at, unit })) n++
    }
    for (const [key, r] of old) {
      if (nowKeys.has(key)) continue
      const cur = await readRow(sql, r.kind, r.id)
      if (!cur || cur.deleted_at) continue
      const was = timesOf(cur)
      await write(sql, { kind: r.kind, id: r.id, deleted: true }, cur, { ...was, at: onTop(at, was.at) })
      n++
    }
    if (unit !== unitOf(before)) await relabel(sql, unit)
    return { written: n, rev: await readCursor(sql) }
  })
}
