/* What the phone read from Health Connect (docs/HEALTH_DATA.md): kept as it came in health.records,
   beside how far each phone has got (health.cursors).

   A batch names the cursor it goes on from (`from`) and the one after it (`to`), and is written
   only while the server still holds `from`, records and cursor in one transaction. So a batch whose
   answer was lost and is sent again, or one that arrives late, changes nothing: the phone hears the
   cursor the server holds and carries on from there. A restored backup takes the cursors back with
   the records, and the phone sends the rest again. */
import type { Db } from './index.ts'

/** A record as the phone sends it. Times are ms since the epoch. */
export interface HealthRecord {
  id: string
  type: string
  origin: string
  start: number
  end?: number | null | undefined
  zoneOffset?: number | null | undefined
  modified: number
  data: Record<string, unknown>
}
export interface HealthBatch {
  source: string
  stream: string
  from: string | null
  to: string
  records: readonly HealthRecord[]
  /** Ids of records deleted on the phone. */
  deleted: readonly string[]
}
export interface HealthUploaded {
  /** False when the server holds another cursor than `from`: nothing was written. */
  applied: boolean
  /** The cursor the server holds now. */
  cursor: string | null
}

// Postgres takes neither a NUL nor half a surrogate pair in text or jsonb. A title or a note
// another app wrote may hold one, and must not keep the rest of its batch out.
const text = (s: string): string => s.replaceAll('\u0000', '').toWellFormed()
function clean(v: unknown): unknown {
  if (typeof v === 'string') return text(v)
  if (Array.isArray(v)) return v.map(clean)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), clean(x)]))
  return v
}
const iso = (ms: number): string => new Date(ms).toISOString()

/** The cursor of every stream this installation has sent anything of. */
export async function healthCursors(db: Db, user: string, source: string): Promise<Record<string, string>> {
  const rows = await db.$client<{ stream: string; cursor: string }[]>`
    select stream, cursor from health.cursors where user_id = ${user} and source = ${source}`
  return Object.fromEntries(rows.map(r => [r.stream, r.cursor]))
}

/** Writes a batch, or nothing when the server's cursor is not the batch's `from`. */
export async function uploadHealth(db: Db, user: string, b: HealthBatch): Promise<HealthUploaded> {
  // Twice in one batch, the last one counts: `on conflict` refuses to touch a row twice.
  const rows = [
    ...new Map(
      b.records.map(r => {
        const id = text(r.id)
        return [
          id,
          {
            hc_id: id,
            type: r.type,
            origin: text(r.origin),
            start_at: iso(r.start),
            end_at: r.end == null ? null : iso(r.end),
            zone_offset: r.zoneOffset ?? null,
            data: clean(r.data),
            modified_at: iso(r.modified)
          }
        ]
      })
    ).values()
  ]
  return db.$client.begin(async sql => {
    // One batch of a stream at a time, a stream without a cursor yet included.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`health:${user}:${b.source}:${b.stream}`}, 0))`
    const [held] = await sql<{ cursor: string }[]>`
      select cursor from health.cursors where user_id = ${user} and source = ${b.source} and stream = ${b.stream}`
    const cursor = held?.cursor ?? null
    if (cursor !== b.from) return { applied: false, cursor }
    if (rows.length)
      // A record already here as it is stays untouched. An older copy (from another phone) never
      // replaces a newer one, but a deleted record that is back is taken as it comes.
      await sql`
        insert into health.records as r
          (user_id, hc_id, type, origin, start_at, end_at, zone_offset, data, modified_at, source)
        select ${user}, x.hc_id, x.type, x.origin, x.start_at, x.end_at, x.zone_offset, x.data, x.modified_at, ${b.source}
        from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(hc_id text, type text, origin text,
          start_at timestamptz, end_at timestamptz, zone_offset integer, data jsonb, modified_at timestamptz)
        on conflict (user_id, hc_id) do update set
          type = excluded.type, origin = excluded.origin, start_at = excluded.start_at, end_at = excluded.end_at,
          zone_offset = excluded.zone_offset, data = excluded.data, modified_at = excluded.modified_at,
          source = excluded.source, deleted_at = null, received_at = now()
        where r.deleted_at is not null
          or (excluded.modified_at >= r.modified_at
            and (r.type, r.origin, r.start_at, r.end_at, r.zone_offset, r.data, r.source)
              is distinct from (excluded.type, excluded.origin, excluded.start_at, excluded.end_at,
                excluded.zone_offset, excluded.data, excluded.source))`
    if (b.deleted.length)
      // Only what this phone sent last: clearing an old phone does not delete the new one's records.
      await sql`
        update health.records set deleted_at = now()
        where user_id = ${user} and source = ${b.source} and deleted_at is null
          and hc_id in (select jsonb_array_elements_text(${JSON.stringify(b.deleted.map(text))}::text::jsonb))`
    await sql`
      insert into health.cursors (user_id, source, stream, cursor)
      values (${user}, ${b.source}, ${b.stream}, ${b.to})
      on conflict (user_id, source, stream) do update set cursor = excluded.cursor, updated_at = now()`
    return { applied: true, cursor: b.to }
  })
}
