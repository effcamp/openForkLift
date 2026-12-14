/* Per-record sync (docs/WAVE3.md): a device sends the records it changed and asks for every record
   changed since it last asked.

   - `applyChanges` takes a batch of changes. Each names the version of the record it was made on
     (`baseVersion`, 0 for a new record). On that version it is written and the record's version
     goes up by one. On another version it is a conflict, and the later edit (`at`, the device's
     time of the edit) wins: a deletion included, so a deletion beats an older edit and loses to a
     newer one. The loser hears what the record is now. `opId` makes a retry harmless: a change
     already applied gets its first answer again and changes nothing.
   - `changesSince` returns every record written after a cursor (its `seq`), tombstones included,
     oldest first, and the cursor to ask from next time.
   - `writeProfile` writes a whole profile document as records, changing only what differs. It
     keeps the records in step with the document sync while devices still use it. */
import type { Db } from './index.ts'
import { liftColumns, splitProfile } from './records.ts'
import type { Kind } from './records.ts'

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
  setting: 'gym.settings',
}
export const KINDS = Object.keys(TABLE_NAMES) as Kind[]
const isKind = (k: unknown): k is Kind => typeof k === 'string' && k in TABLE_NAMES

// Lifted column names, as SQL columns.
const COLUMN: Record<string, string> = { date: 'date', exerciseIds: 'exercise_ids', weight: 'weight', tag: 'tag', map: 'map', key: 'key' }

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
}

export interface SyncedRecord {
  kind: Kind
  id: string
  version: number
  seq: number
  ord: number | null
  deleted: boolean
  data: unknown
}

export type ChangeResult =
  | { opId: string, status: 'ok', version: number, seq: number }
  | { opId: string, status: 'kept', record: SyncedRecord }
  | { opId: string, status: 'invalid', error: string }

type Row = { id: string, version: number, seq: string | number, ord: number | null, deleted_at: Date | null, edited_at: string | number | null, data: unknown }
const toRecord = (kind: Kind, r: Row): SyncedRecord => ({
  kind, id: r.id, version: r.version, seq: Number(r.seq), ord: r.ord, deleted: !!r.deleted_at, data: r.data,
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
// follow the data (left as they were for a deletion).
// postgres.js's own types do not follow its dynamic helpers (a table name, a row object), so the
// handle is untyped in here.
type AnySql = any
async function write(sql: AnySql, c: Change, cur: Row | null): Promise<{ version: number, seq: number }> {
  const table = sql(TABLE_NAMES[c.kind])
  const version = (cur?.version || 0) + 1
  const deleted = !!c.deleted
  const data = deleted ? (cur?.data ?? null) : (c.data ?? null)
  const ord = c.ord !== undefined ? c.ord : (cur?.ord ?? null)
  const lifted = deleted ? {} : liftColumns(c.kind, c.id, data)
  const cols: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(lifted)) cols[COLUMN[k]!] = v
  // Drizzle sets the shared client to pass JSON and dates through as they are, so they go as text.
  const now = new Date().toISOString()
  const row = {
    id: c.id, version, ord, edited_at: c.at, deleted_at: deleted ? now : null,
    data: data === null ? null : JSON.stringify(data), updated_at: now, ...cols,
  }
  const [out]: { seq: string }[] = await sql`
    insert into ${table} ${sql(row)}
    on conflict (id) do update set ${sql(row, Object.keys(row).filter(k => k !== 'id'))}, seq = nextval('core.change_seq')
    returning seq`
  return { version, seq: Number(out!.seq) }
}

/** Applies a batch of changes in order, each in its own transaction. */
export async function applyChanges(db: Db, changes: Partial<Change>[]): Promise<ChangeResult[]> {
  const out: ChangeResult[] = []
  for (const raw of changes) {
    const error = invalidChange(raw)
    if (error) { out.push({ opId: String(raw?.opId ?? ''), status: 'invalid', error }); continue }
    const c = raw as Change
    const result = await db.$client.begin(async sql => {
      const seen = await sql<{ result: ChangeResult }[]>`select result from core.sync_ops where op_id = ${c.opId}`
      if (seen.length) return seen[0]!.result
      const [cur = null] = await sql<Row[]>`select id, version, seq, ord, deleted_at, edited_at, data from ${sql(TABLE_NAMES[c.kind])} where id = ${c.id} for update`
      let r: ChangeResult
      const onBase = (cur?.version || 0) === c.baseVersion
      // A conflict: the later edit wins, the incoming one on a tie. A record from the import has
      // no edit time and loses to any edit.
      if (onBase || !cur || c.at >= Number(cur.edited_at ?? -Infinity)) {
        // Deleting what is already deleted, or a record that never was, changes nothing.
        if (c.deleted && (!cur || cur.deleted_at)) r = cur ? { opId: c.opId, status: 'ok', version: cur.version, seq: Number(cur.seq) } : { opId: c.opId, status: 'ok', version: 0, seq: 0 }
        else r = { opId: c.opId, status: 'ok', ...(await write(sql, c, cur)) }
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
    from next, and `more` says whether there is more past it. */
export async function changesSince(db: Db, since: number, limit = 1000): Promise<{ records: SyncedRecord[], cursor: number, more: boolean }> {
  const sql = db.$client
  const parts = KINDS.map(k => sql`select ${k}::text as kind, id, version, seq, ord, deleted_at, edited_at, data from ${sql(TABLE_NAMES[k])} where seq > ${since}`)
  const union = parts.reduce((a, b) => sql`${a} union all ${b}`)
  const rows = await sql<(Row & { kind: Kind })[]>`select * from (${union}) all_records order by seq limit ${limit + 1}`
  const more = rows.length > limit
  const records = rows.slice(0, limit).map(r => toRecord(r.kind, r))
  const cursor = records.length ? records[records.length - 1]!.seq : since
  return { records, cursor, more }
}

/** The newest place in the sequence: a device that has everything asks from here. */
export async function currentCursor(db: Db): Promise<number> {
  const [r] = await db.$client<{ v: string | null }[]>`select last_value as v from core.change_seq where is_called`
  return r?.v != null ? Number(r.v) : 0
}

// Postgres keeps jsonb keys in its own order, so two copies are compared with their keys sorted.
const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical((v as Record<string, unknown>)[k])]))
  : v
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

/** Writes the document `S` as records, edited at `at`: a record that differs is rewritten, one the
    document no longer has is deleted, the rest stay as they are. Returns how many were written. */
export async function writeProfile(db: Db, S: Record<string, unknown>, at = Date.now()): Promise<number> {
  const want = new Map(splitProfile(S).map(r => [r.kind + '\u0000' + r.id, r]))
  return db.$client.begin(async sql => {
    await sql`select pg_advisory_xact_lock(hashtext('forklift.gym.profile'))`
    let n = 0
    for (const kind of KINDS) {
      const rows = await sql<Row[]>`select id, version, seq, ord, deleted_at, edited_at, data from ${sql(TABLE_NAMES[kind])}`
      const have = new Map(rows.map(r => [r.id, r]))
      for (const r of rows) {
        if (r.deleted_at || want.has(kind + '\u0000' + r.id)) continue
        await write(sql, { opId: '', kind, id: r.id, baseVersion: r.version, at, deleted: true }, r); n++
      }
      for (const [key, rec] of want) {
        if (rec.kind !== kind) continue
        const cur = have.get(rec.id) || null
        if (cur && !cur.deleted_at && same(cur.data, rec.data ?? null) && (cur.ord ?? null) === rec.ord) continue
        await write(sql, { opId: '', kind, id: rec.id, baseVersion: cur?.version || 0, at, ord: rec.ord, data: rec.data }, cur); n++
        want.delete(key)
      }
    }
    return n
  })
}
