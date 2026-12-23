/* Weigh-ins and measurements by an id that never changes (docs/design/SYNC.md, "Weigh-ins"). Up to v0.71 a record was a
   day, named by its day and last edit. This makes one of each reading, once, as a part of `migrate`. It is no SQL: the
   ids have to be the ones the app comes to for its own copy, so both use core's reading-ids.ts.

   All of it is done or nothing, under the profile's lock:

   - each reading becomes a record with the time its day was last edited, so that an edit that waits on a phone wins or
     loses as before. Two copies of one reading become one. Two that may be two weigh-ins both stay;
   - what was deleted leaves a tombstone for each reading, with its time, for a device that has not heard of it;
   - a measurement keeps its name and now says it. One that is there twice with the same values becomes one;
   - the rows as they were stay in `core.record_moves`;
   - every record gets a new place in the sequence, so that every device hears of it, and a start of the server is noted
     before that (schema.ts serverStarts). */
import { fixReadings, type FixedReading } from '@forklift/core/reading-ids'
import type { TransactionSql } from 'postgres'
import type { Db } from './index.ts'
import { liftColumns } from './records.ts'
import { lockProfile, noteStartIn } from './sync.ts'

const DONE = 'weigh-in-ids'

/** A record as it was. */
export interface Row {
  id: string
  data: unknown
  unit: string | null
  edited_at: string | number | null
  deleted_at: Date | string | null
}
export interface NewRow {
  id: string
  data: unknown
  unit: string | null
  editedAt: number | null
  deletedAt: Date | string | null
}

/** Whether it had anything to do. */
export async function fixWeighInIds(db: Db): Promise<boolean> {
  return db.$client.begin(async sql => {
    await lockProfile(sql)
    const [first] = await sql`insert into core.record_moves (id) values (${DONE}) on conflict do nothing returning id`
    if (!first) return false
    const read = (table: string) => sql<Row[]>`
      select id, data, unit, edited_at, deleted_at from ${sql(table)} order by seq`
    const [weighIns, measurements] = [await read('gym.weigh_ins'), await read('gym.measurements')]
    if (!weighIns.length && !measurements.length) return false
    await noteStartIn(sql)
    const was = JSON.stringify({ weighIns, measurements })
    await sql`update core.record_moves set was = ${was}::jsonb where id = ${DONE}`
    const [mode] = await sql<{ mode: string | null }[]>`
      select data #>> '{}' as mode from gym.settings where id = 'bwDaily' and deleted_at is null`
    await sql`delete from gym.weigh_ins`
    await put(sql, 'gym.weigh_ins', 'weigh_in', fixedWeighIns(weighIns, mode?.mode ?? 'first'))
    for (const { d, at: when } of goneDays(weighIns))
      await sql`insert into gym.map_entries ${sql({
        id: `weighInsGone:${d}`,
        map: 'weighInsGone',
        key: d,
        data: JSON.stringify({ _ts: when }),
        edited_at: 0
      })} on conflict (id) do nothing`
    const named = fixedMeasurements(measurements.filter(r => !r.deleted_at))
    await sql`delete from gym.measurements where id = any(${named.map(r => r.id)})`
    await put(sql, 'gym.measurements', 'measurement', named)
    return true
  })
}

const at = (r: Pick<Row, 'edited_at'>) => (r.edited_at === null ? null : Number(r.edited_at))

/** The days as readings, and what is left of the deleted ones. */
export function fixedWeighIns(all: readonly Row[], mode: string): NewRow[] {
  const rows = all.map(withDay)
  const by = new Map(rows.map(r => [r.id, r]))
  const live = rows.filter(r => !r.deleted_at)
  const fixed = fixReadings(
    live.map(r => ({ name: r.id, day: r.data })),
    mode
  )
  const out = new Map<string, NewRow>()
  for (const { id, data, from } of [...fixed.readings, ...fixed.left].filter(isNamed)) {
    const { unit = null, edited_at = null } = by.get(from) ?? {}
    out.set(id, { id, data, unit, editedAt: at({ edited_at }), deletedAt: null })
  }
  const bury = (id: string, row: Row, data: unknown = null) => {
    const was = out.get(id)
    if (was && (!was.deletedAt || (was.editedAt ?? 0) >= (at(row) ?? 0))) return
    const when = row.deleted_at ?? new Date(at(row) ?? Date.now())
    out.set(id, { id, data, unit: row.unit, editedAt: at(row), deletedAt: when })
  }
  // Where a reading was deleted from a day that is still there, or was then, only its name is left.
  const goneFrom = (gone: { id: string; from: string }[]) => {
    for (const g of gone) bury(g.id, by.get(g.from) as Row)
  }
  goneFrom(fixed.gone)
  for (const r of rows.filter(x => x.deleted_at)) {
    const was = fixReadings([{ name: r.id, day: r.data }], mode)
    for (const { id, data } of was.readings.filter(isNamed)) bury(id, r, data)
    goneFrom(was.gone)
  }
  return [...out.values()]
}
/** A row that lost its day still says it in its name. */
function withDay(r: Row): Row {
  const [d] = /^\d{4}-\d{2}-\d{2}/.exec(r.id) ?? []
  if (!d || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) return r
  return typeof (r.data as { d?: unknown }).d === 'string' ? r : { ...r, data: { ...r.data, d } }
}
/** The days that were deleted whole, and when. Health Connect brought nothing back that was taken on one before that,
    whichever app it is from; those of later say what they were of themselves (core/weigh-ins.ts `weighInsGone`). */
export function goneDays(rows: readonly Row[]): { d: string; at: number }[] {
  const dayOf = (r: Row) => /^\d{4}-\d{2}-\d{2}/.exec(r.id)?.[0] ?? ''
  const live = new Set(rows.filter(r => !r.deleted_at).map(dayOf))
  const out = new Map<string, number>()
  for (const r of rows) {
    const d = dayOf(r)
    if (d && !live.has(d)) out.set(d, Math.max(at(r) ?? 0, out.get(d) ?? 0))
  }
  return [...out].map(([d, when]) => ({ d, at: when }))
}
const isNamed = (r: FixedReading) => !r.id.startsWith('#')

/** The measurements with their name in them, those that say the same of one day once: the one that was edited last. */
export function fixedMeasurements(rows: readonly Row[]): NewRow[] {
  const said = new Map<string, NewRow>()
  const out: NewRow[] = []
  for (const r of rows.toSorted((a, b) => (at(b) ?? 0) - (at(a) ?? 0) || (a.id < b.id ? -1 : 1))) {
    const row: NewRow = { id: r.id, data: r.data, unit: r.unit, editedAt: at(r), deletedAt: null }
    out.push(row)
    if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) continue
    row.data = { ...r.data, id: r.id }
    const { t: _, id: __, ...values } = r.data as Record<string, unknown>
    const says = JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)))
    if (said.has(says)) row.deletedAt = new Date()
    else said.set(says, row)
  }
  return out
}

async function put(
  sql: TransactionSql,
  table: string,
  kind: 'weigh_in' | 'measurement',
  rows: NewRow[]
): Promise<void> {
  // Drizzle sets the shared client to pass JSON and dates through as they are, so they go as text.
  const now = new Date().toISOString()
  const all = rows.map(r => {
    const lifted = liftColumns(kind, r.id, r.data)
    return {
      id: r.id,
      data: r.data == null ? null : JSON.stringify(r.data),
      unit: r.unit,
      edited_at: r.editedAt,
      deleted_at: r.deletedAt === null ? null : new Date(r.deletedAt).toISOString(),
      updated_at: now,
      date: (lifted.date as string | null) ?? null,
      ...(kind === 'weigh_in' ? { weight: (lifted.weight as number | null) ?? null } : {})
    }
  })
  for (let i = 0; i < all.length; i += 500) await sql`insert into ${sql(table)} ${sql(all.slice(i, i + 500))}`
}
