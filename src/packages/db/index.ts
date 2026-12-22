/* The one Postgres, from Node (docs/ARCHITECTURE.md): open it, bring its schemas up to date, and read and
   write the gym profile as records. */
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import * as schema from './schema.ts'
import { liftColumns, joinProfile } from './records.ts'
import { recordsOf } from './sync.ts'
import type { Kind, ProfileRecord } from './records.ts'
import { asUnit, dataIn } from './units.ts'

export { schema }
export * from './records.ts'
export * from './sync.ts'
export type { Unit } from './units.ts'
export * from './server-store.ts'
export * from './body.ts'
export * from './training.ts'
export * from './usage.ts'
export * from './health.ts'
export * from './health-types.ts'
export * from './health-read.ts'

export type Db = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql }

/** The table that holds each kind of record. */
export const TABLES = {
  workout: schema.workouts,
  routine: schema.routines,
  exercise: schema.exercises,
  programme: schema.programmes,
  weigh_in: schema.weighIns,
  measurement: schema.measurements,
  day_form: schema.dayForms,
  day_note: schema.dayNotes,
  gym_card: schema.gymCards,
  equipment_profile: schema.equipmentProfiles,
  map_entry: schema.mapEntries,
  setting: schema.settings
} as const satisfies Record<Kind, unknown>

const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url))

/* How long a transaction may sit waiting for this process. A frozen one that keeps its connection would
   otherwise hold the profile's lock (sync.ts), and with it every write of records, for good. */
const IDLE_IN_TRANSACTION_MS = 30_000

/** Opens the database at `url` (postgres://…). Close it with `db.$client.end()`. */
export function openDb(url: string, { max = 5 }: { max?: number } = {}): Db {
  const client = postgres(url, {
    max,
    onnotice: () => {},
    connection: { idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_MS }
  })
  return drizzle(client, { schema }) as Db
}

/** Brings the core, gym and health schemas up to date. Safe to run on every start. */
export async function migrate(db: Db): Promise<void> {
  await runMigrations(db, {
    migrationsFolder: MIGRATIONS,
    migrationsTable: 'forklift_migrations',
    migrationsSchema: 'drizzle'
  })
}

/** Whether the gym profile has any record yet, a deleted one included. */
export async function hasProfile(db: Db): Promise<boolean> {
  for (const t of new Set(Object.values(TABLES))) {
    const rows = await db.select({ id: t.id }).from(t).limit(1)
    if (rows.length) return true
  }
  return false
}

/**
 * The one-time import (docs/design/SYNC.md): the profile document `S` (a `state-<uid>.json` of the gym
 * API, or the app's own copy) written as records. Only into an empty profile, in one transaction:
 * false, and nothing written, when there are records already.
 */
export async function importProfile(db: Db, S: Record<string, unknown>): Promise<boolean> {
  const records = recordsOf(S)
  const unit = typeof S.unit === 'string' ? S.unit : null
  return db.transaction(async tx => {
    // The lock of every write of records (sync.ts lockProfile): a second import waits here, then finds
    // the first one's records.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('forklift.gym.profile'))`)
    if (await hasProfile(tx as unknown as Db)) return false
    const byKind = new Map<Kind, ProfileRecord[]>()
    for (const r of records) byKind.set(r.kind, [...(byKind.get(r.kind) || []), r])
    for (const [kind, list] of byKind) {
      const t = TABLES[kind]
      for (let i = 0; i < list.length; i += 500) {
        await tx.insert(t).values(
          list.slice(i, i + 500).map(r => ({
            id: r.id,
            ord: r.ord,
            data: r.data ?? null,
            unit,
            ...liftColumns(kind, r.id, r.data)
          })) as never
        )
      }
    }
    return true
  })
}

/** Every live record of the profile, each with the unit it says its weights are in. */
export async function loadRecords(
  db: Pick<Db, 'select'>
): Promise<(ProfileRecord & { unit: string | null })[]> {
  const out: (ProfileRecord & { unit: string | null })[] = []
  for (const [kind, t] of Object.entries(TABLES) as [Kind, (typeof TABLES)[Kind]][]) {
    const rows = await db.select({ id: t.id, ord: t.ord, data: t.data, unit: t.unit }).from(t).where(sql`${t.deletedAt} is null`)
    for (const r of rows) out.push({ kind, ...r })
  }
  return out
}

/** The profile document, put back together from its live records, as they were at one moment. All of it is in the
    profile's unit: a record still in the one before a switch is converted, so that whoever reads the document, and
    writes it back (an API token, writeDiff), has no kg number under an lb label. */
export async function loadProfile(db: Db): Promise<Record<string, unknown>> {
  const records = await db.transaction(loadRecords, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  return profileIn(records)
}
/** The document these records make, in the unit their `unit` setting says. */
export function profileIn(records: (ProfileRecord & { unit?: string | null })[]): Record<string, unknown> {
  const unit = asUnit(records.find(r => r.kind === 'setting' && r.id === 'unit')?.data)
  const turned = dataIn(records, unit, unit)
  const inUnit = records.map(r => (turned.has(r) ? { ...r, data: turned.get(r) } : r))
  return joinProfile(inUnit.filter(r => r.data !== undefined))
}
