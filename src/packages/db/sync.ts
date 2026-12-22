/* Per-record sync (docs/design/SYNC.md): a device sends the records it changed and asks for every record
   changed since it last asked.

   - `applyChanges` takes a batch of changes. Each names the version of the record it was made on
     (`baseVersion`, 0 for a new record). On that version it is written and the record's version
     goes up by one. On another version it is a conflict, and the later edit (`at`, the device's
     time of the edit) wins: a deletion included, so a deletion beats an older edit and loses to a
     newer one. A device stamps `at` on the server's clock (it corrects its own by the `now` of
     every sync answer), and an `at` in the server's future is taken as now, so a phone whose
     clock runs ahead cannot win every conflict (#92). The loser hears what the record is now. `opId` makes a retry harmless: a change
     already applied gets its first answer again and changes nothing.
     A change may say which unit its weights are in (`unit`). When the profile is in the other one by then, it
     is answered `invalid` with OTHER_UNIT and not remembered: the device pulls the switch, converts, and sends
     it anew. One that does not say (an older app) is taken to be in the profile's unit. Each record keeps the
     unit it was written in, so a device that switches knows what was written before the switch (#442).
   - `changesSince` returns every record written after a cursor (its `seq`), tombstones included,
     oldest first, and the cursor to ask from next time.
   - `noteStart` and `serverStart` tell a device that the database was put back to an earlier backup (#502).
   - `switchUnit` puts the whole profile in kg or lb, at once and for every device (#502).
   - `writeDiff` writes what changed between two copies of the profile document: how the gym API
     keeps the records in step with a save of the document (an app that still syncs the document,
     an API token's write).
   - `writeProfile` writes a whole profile document as records, changing only what differs.

   Two at once (#192, #426): every write holds the profile's lock until it is committed, a push for one
   change at a time, so two pushes take turns change by change. Records are then committed in the
   order of their `seq`, which is what lets a pull go on from the last one it saw without taking the
   lock. Whatever writes a record takes that lock first. */
import { randomBytes } from 'node:crypto'
import type { TransactionSql } from 'postgres'
import type { Db } from './index.ts'
import { LIST_KINDS, OTHER_UNIT, inNewForm, liftColumns, listIds, placeList, splitProfile } from './records.ts'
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
const isKind = (k: unknown): k is Kind => typeof k === 'string' && k in TABLE_NAMES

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
  data: unknown
  unit: string | null
}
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
  if (!isKind(c.kind)) return 'unknown kind'
  if (typeof c.id !== 'string' || !c.id || c.id.length > 300) return 'id required'
  if (!Number.isInteger(c.baseVersion) || (c.baseVersion as number) < 0) return 'baseVersion required'
  if (typeof c.at !== 'number' || !Number.isFinite(c.at)) return 'at required'
  if (c.kind === 'map_entry' && !c.id.includes(':')) return 'a map entry id is <map>:<key>'
  if (!c.deleted && !('data' in c)) return 'data or deleted required'
  return null
}

// One row written: the next version and the next place in the sequence; the lifted columns
// follow the data (left as they were for a deletion, but for a map entry's, which are its id).
// postgres.js's own types do not follow its dynamic helpers (a table name, a row object), so the
// handle is untyped in here.
type AnySql = any
async function write(sql: AnySql, c: Change, cur: Row | null): Promise<{ version: number; seq: number }> {
  const table = sql(TABLE_NAMES[c.kind])
  const version = (cur?.version || 0) + 1
  const deleted = !!c.deleted
  // A deleted record stays as it was, in the unit it was in.
  const { data = null, unit = null } = (deleted ? cur : c) ?? {}
  const ord = c.ord !== undefined ? c.ord : (cur?.ord ?? null)
  // A map entry's columns come from its id and may not be null, which Postgres checks on the row to
  // insert even when the record is there and only updated: a deletion needs them too.
  const lifted = deleted && c.kind !== 'map_entry' ? {} : liftColumns(c.kind, c.id, data)
  const cols: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(lifted)) cols[COLUMN[k]!] = v
  // Drizzle sets the shared client to pass JSON and dates through as they are, so they go as text.
  const now = new Date().toISOString()
  const row = {
    id: c.id,
    version,
    ord,
    // Made on top of the edit before it, so never older: an item only placed anew comes with 0.
    edited_at: Math.max(c.at, Number(cur?.edited_at ?? c.at)),
    deleted_at: deleted ? now : null,
    data: data === null ? null : JSON.stringify(data),
    unit,
    updated_at: now,
    ...cols
  }
  const [out]: { seq: string }[] = await sql`
    insert into ${table} ${sql(row)}
    on conflict (id) do update set ${sql(
      row,
      Object.keys(row).filter(k => k !== 'id')
    )}, seq = nextval('core.change_seq')
    returning seq`
  return { version, seq: Number(out!.seq) }
}

/** Waits for every write of records under way, and keeps new ones out until the transaction ends. A
    statement of its own, so that the one after it sees what was committed meanwhile. */
const lockProfile = (sql: TransactionSql) => sql`select pg_advisory_xact_lock(hashtext('forklift.gym.profile'))`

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

/** The unit the profile is in, and the last switch to it. */
export interface UnitSwitch {
  unit: Unit
  /** Whether that switch converted the numbers; false when it changed only the label, or there was none. When two
      devices made the same one, whether either did. */
  convert: boolean
  /** The place of the `unit` record: a device that has read up to there has heard of the switch. An app that says the
      same unit again moves it, so what a device has to convert goes by the unit its copy is in. 0 when the profile
      never said one. */
  seq: number
}
async function lastSwitch(sql: Db['$client'] | TransactionSql): Promise<UnitSwitch> {
  const rows = await sql<{ id: string; seq: string; data: unknown }[]>`
    select id, seq, data from gym.settings where id in ('unit', 'unitSet') and deleted_at is null`
  const [unit, set] = ['unit', 'unitSet'].map(id => rows.find(r => r.id === id))
  const { convert } = (set?.data ?? {}) as { convert?: boolean }
  return { unit: asUnit(unit?.data), convert: !!convert, seq: Number(unit?.seq ?? 0) }
}
export const unitSwitch = (db: Db): Promise<UnitSwitch> => lastSwitch(db.$client)

/** Puts the profile in `to`: every number converted, or with `convert` false all of them left as they are under the
    new label. All of it or nothing, and nothing when it is in that unit already, so a device that got no answer asks
    again without harm. The devices hear of it in their next pull, as of a switch an app made by itself: first the two
    settings (`unit`, and `unitSet` with when and how), then each record whose numbers are others now. */
export async function switchUnit(db: Db, to: Unit, convert: boolean): Promise<UnitSwitch> {
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    const is = asUnit(await profileUnit(sql))
    if (is === to) return lastSwitch(sql)
    const rows: (Row & { kind: Kind })[] = []
    for (const kind of KINDS)
      for (const r of await sql<
        Row[]
      >`select id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[kind])}`)
        rows.push({ ...r, kind })
    const now = Date.now()
    const set = async (id: string, data: unknown) => {
      const cur = rows.find(r => r.kind === 'setting' && r.id === id) ?? null
      await write(sql, { opId: '', kind: 'setting', id, baseVersion: cur?.version ?? 0, at: now, data, unit: to }, cur)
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
    // Converting is no edit: the record keeps the time of its last one, and an edit still on its way is weighed by that.
    await Promise.all(
      [...dataIn(live, unit, is)]
        .filter(([r, data]) => !same(r.data, data))
        .map(([r, data]) => {
          const c = { opId: '', kind: r.kind, id: r.id, baseVersion: r.version, at: 0, unit }
          return write(sql, data === undefined ? { ...c, deleted: true } : { ...c, data }, r)
        })
    )
    if (!convert) await relabel(sql, to)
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

/** Writes a change to a profile in `unit`. */
async function writeIn(sql: TransactionSql, unit: string | null, sent: Change, cur: Row | null) {
  const c = sameSwitch(sent, cur, unit)
  const written = await write(sql, { ...c, unit: c.unit ?? unit }, cur)
  if (relabels(c)) await relabel(sql, unit)
  return written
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
      const [cur = null] = await sql<
        Row[]
      >`select id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[c.kind])} where id = ${c.id} for update`
      let r: ChangeResult
      const onBase = (cur?.version || 0) === c.baseVersion
      // A conflict: the later edit wins, the incoming one on a tie. A record from the import has
      // no edit time and loses to any edit.
      if (onBase || !cur || c.at >= Number(cur.edited_at ?? -Infinity)) {
        // Deleting what is already deleted, or a record that never was, changes nothing but when it was deleted
        // last: an edit made before that does not bring it back.
        if (c.deleted && (!cur || cur.deleted_at)) {
          if (cur && c.at > Number(cur.edited_at ?? -Infinity))
            await sql`update ${sql(TABLE_NAMES[c.kind])} set edited_at = ${c.at} where id = ${c.id}`
          r = cur
            ? { opId: c.opId, status: 'ok', version: cur.version, seq: Number(cur.seq) }
            : { opId: c.opId, status: 'ok', version: 0, seq: 0 }
        } else r = { opId: c.opId, status: 'ok', ...(await writeIn(sql, unit, c, cur)) }
      } else {
        r = { opId: c.opId, status: 'kept', record: toRecord(c.kind, cur) }
      }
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
  const sql = db.$client
  const parts = KINDS.map(
    k =>
      sql`select ${k}::text as kind, id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[k])} where seq > ${since}`
  )
  const union = parts.reduce((a, b) => sql`${a} union all ${b}`)
  const rows = await sql<(Row & { kind: Kind })[]>`select * from (${union}) all_records order by seq limit ${limit + 1}`
  const more = rows.length > limit
  const records = rows.slice(0, limit).map(r => toRecord(r.kind, r))
  const cursor = records.length ? records[records.length - 1]!.seq : since
  return { records, cursor, more }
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
  const id = `${Date.now()}-${randomBytes(6).toString('hex')}`
  await db.$client.begin(async sql => {
    await lockProfile(sql)
    const last = KINDS.map(k => sql`select max(seq) as seq from ${sql(TABLE_NAMES[k])}`).reduce(
      (a, b) => sql`${a} union all ${b}`
    )
    await sql`insert into core.server_starts (id, cursor) select ${id}, coalesce(max(seq), 0) from (${last}) lasts`
  })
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
export async function serverStart(db: Db, heard?: Heard): Promise<{ start: string | null; putBackTo: number | null }> {
  const after = heard?.start ?? ''
  const [r] = await db.$client<{ start: string | null; there: boolean | null; began: string | null }[]>`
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
      const rows = await sql<
        Row[]
      >`select id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[kind])}`
      const have = new Map(rows.map(r => [r.id, r]))
      for (const r of rows) {
        if (r.deleted_at || want.has(kind + '\u0000' + r.id)) continue
        await write(sql, { opId: '', kind, id: r.id, baseVersion: r.version, at, deleted: true }, r)
        n++
      }
      for (const [key, rec] of want) {
        if (rec.kind !== kind) continue
        const cur = have.get(rec.id) || null
        if (cur && !cur.deleted_at && same(cur.data, rec.data ?? null) && (cur.ord ?? null) === rec.ord) continue
        await write(
          sql,
          {
            opId: '',
            kind,
            id: rec.id,
            baseVersion: cur?.version || 0,
            at,
            ord: rec.ord,
            data: rec.data,
            unit: unitOf(S)
          },
          cur
        )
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

/** Whether a record holds this already: the same data, and not in another unit. */
const holds = (r: Row, is: { data?: unknown; unit: string | null }) =>
  same(r.data, is.data) && (!r.unit || !is.unit || r.unit === is.unit)

/** Writes one record of the new document unless it is what the writer saw (`prev`) and keeps its
    place, or what the table already holds. Returns whether it wrote. */
async function writeChanged(
  sql: TransactionSql,
  r: ProfileRecord,
  prev: ProfileRecord | undefined,
  place: number | undefined,
  { at, unit }: { at: number; unit: string | null }
): Promise<boolean> {
  const left = !!prev && same(prev.data, r.data)
  if (left && place === undefined) return false
  const [cur = null] = await sql<
    Row[]
  >`select id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[r.kind])} where id = ${r.id} for update`
  const ord = place !== undefined ? place : r.kind in LIST_KINDS ? (cur?.ord ?? r.ord) : null
  const live = cur && !cur.deleted_at ? cur : null
  // What the writer left as it was stays so, in the unit it is in: they may have read it converted (loadProfile).
  const is = left && live ? { data: live.data, unit: live.unit } : { data: r.data, unit }
  if (live && (live.ord ?? null) === ord && holds(live, is)) return false
  await write(sql, { opId: '', kind: r.kind, id: r.id, baseVersion: cur?.version || 0, at, ord, ...is }, cur)
  return true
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
  const now = recordsOf(after)
  const nowKeys = new Set(now.map(r => r.kind + '\u0000' + r.id))
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    if (baseRev !== undefined && (await readCursor(sql)) !== baseRev) throw new RevisionMoved()
    // The places the records have for every list, so a moved or new item lands between its neighbours.
    const places = new Map<string, Map<string, number>>()
    for (const [kind, field] of Object.entries(LIST_KINDS) as [Kind, string][]) {
      const list = Array.isArray(after[field]) ? (after[field] as unknown[]) : []
      if (!list.length) continue
      const rows = await sql<
        { id: string; ord: number | null }[]
      >`select id, ord from ${sql(TABLE_NAMES[kind])} where deleted_at is null`
      const have = new Map(rows.map(r => [r.id, r.ord]))
      const ids = listIds(list)
      // An item the writer did not move keeps its place; one it moved is placed again.
      const stay = notMoved(ids, Array.isArray(before[field]) ? listIds(before[field] as unknown[]) : [])
      places.set(
        kind,
        placeList(ids, id => (stay(id) ? have.get(id) : undefined))
      )
    }
    let n = 0
    const unit = unitOf(after)
    for (const r of now) {
      const prev = old.get(r.kind + '\u0000' + r.id)
      if (await writeChanged(sql, r, prev, places.get(r.kind)?.get(r.id), { at, unit })) n++
    }
    for (const [key, r] of old) {
      if (nowKeys.has(key)) continue
      const [cur = null] = await sql<
        Row[]
      >`select id, version, seq, ord, deleted_at, edited_at, data, unit from ${sql(TABLE_NAMES[r.kind])} where id = ${r.id} for update`
      if (!cur || cur.deleted_at) continue
      await write(sql, { opId: '', kind: r.kind, id: r.id, baseVersion: cur.version, at, deleted: true }, cur)
      n++
    }
    if (unit !== unitOf(before)) await relabel(sql, unit)
    return { written: n, rev: await readCursor(sql) }
  })
}
