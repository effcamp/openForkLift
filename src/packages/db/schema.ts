/* The one Postgres (docs/WAVE3.md). Two schemas live here:

     core  what belongs to no one domain: the owner and the sessions (the one login), the rest of
           the server's own state, the day note, and the change sequence every synced record
           takes its `seq` from.
     gym   the training profile, one table per kind of record (src/records.ts).

   Nutrition keeps its own tables and migrations for now (src/packages/food/migrations) and moves into
   a `nutrition` schema of the same database later in Wave 3.

   One owner per server, so no table has a user column. Every synced table has the same
   bookkeeping columns: `version` counts the record's own writes (a device sends the version it
   last saw), `seq` is where the write sits in the one change sequence (a device asks for every
   record past the `seq` it has), and `deleted_at` marks a tombstone, which stays so the deletion
   reaches every device. `data` is the record as the app knows it; a few columns are lifted out of
   it for queries and are rewritten from `data` on every write. */
import { sql } from 'drizzle-orm'
import { bigint, date, doublePrecision, index, integer, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

export const core = pgSchema('core')
export const gym = pgSchema('gym')

/** The change sequence: every write to a synced record takes the next value as its `seq`. */
export const changeSeq = core.sequence('change_seq')

const synced = () => ({
  id: text('id').primaryKey(),
  version: integer('version').notNull().default(1),
  seq: bigint('seq', { mode: 'number' }).notNull().default(sql`nextval('core.change_seq')`),
  // Position in an ordered list (routines, cards): the app's own order survives the round trip.
  ord: doublePrecision('ord'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  // When the device made the edit (ms), which decides a conflict: the later edit wins. Null for
  // a record that came in through the one-time import.
  editedAt: bigint('edited_at', { mode: 'number' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  // JSON null is stored as SQL null: a setting such as targetW is often null.
  data: jsonb('data')
})
const bySeq = (name: string) => (t: { seq: AnyPgColumn }) => [index(name).on(t.seq)]

/* ---------------------------------------------------------------- core ---- */

/** The answer to every sync change already applied, by its `opId`: a retried batch gets the same
    answers and changes nothing. Old entries are dropped after 30 days. */
export const syncOps = core.table('sync_ops', {
  opId: text('op_id').primaryKey(),
  result: jsonb('result').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

/** The profiles of the server: the owner (`data.owner`), and on a server from before the one
    owner rule, the older profiles. `data` is the profile as the gym API keeps it (name, password
    hash, settings); `ord` keeps their order, which decides the owner of such an old server. */
export const users = core.table('users', {
  id: text('id').primaryKey(),
  ord: integer('ord').notNull(),
  name: text('name'),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** Every browser and device signed in (src/services/api/sessions.js): only the token's hash. */
export const sessions = core.table(
  'sessions',
  {
    id: text('id').primaryKey(),
    ord: integer('ord').notNull(),
    userId: text('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    data: jsonb('data').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [index('sessions_user').on(t.userId)]
)

/** The rest of the server's own state, one row per collection (push subscriptions, API tokens,
    OAuth clients, ...), as the gym API keeps it in memory. */
export const serverState = core.table('server_state', {
  name: text('name').primaryKey(),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** One note per date (docs/WAVE2_DESIGN.md, one day note). `id` is the date. */
export const dayNotes = core.table(
  'day_notes',
  {
    ...synced(),
    date: date('date'),
    tag: text('tag')
  },
  bySeq('day_notes_seq')
)

/* ----------------------------------------------------------------- gym ---- */

export const workouts = gym.table(
  'workouts',
  {
    ...synced(),
    date: date('date'),
    exerciseIds: text('exercise_ids').array()
  },
  t => [index('workouts_seq').on(t.seq), index('workouts_date').on(t.date)]
)

export const routines = gym.table('routines', synced(), bySeq('routines_seq'))
/** The profile's own exercises (customEx). The catalogue's stay in the app. */
export const exercises = gym.table('exercises', synced(), bySeq('exercises_seq'))
export const programmes = gym.table('programmes', synced(), bySeq('programmes_seq'))

export const weighIns = gym.table(
  'weigh_ins',
  {
    ...synced(),
    date: date('date'),
    weight: doublePrecision('weight')
  },
  t => [index('weigh_ins_seq').on(t.seq), index('weigh_ins_date').on(t.date)]
)

export const measurements = gym.table(
  'measurements',
  {
    ...synced(),
    date: date('date')
  },
  t => [index('measurements_seq').on(t.seq), index('measurements_date').on(t.date)]
)

/** The daily check-in before a workout, one per date. `id` is the date. */
export const dayForms = gym.table(
  'day_forms',
  {
    ...synced(),
    date: date('date')
  },
  bySeq('day_forms_seq')
)

export const gymCards = gym.table('gym_cards', synced(), bySeq('gym_cards_seq'))
export const equipmentProfiles = gym.table('equipment_profiles', synced(), bySeq('equipment_profiles_seq'))

/** One entry of a keyed map (exWeights, plates, loadKind, …): `id` is `<map>:<key>`. */
export const mapEntries = gym.table(
  'map_entries',
  {
    ...synced(),
    map: text('map').notNull(),
    key: text('key').notNull()
  },
  t => [index('map_entries_seq').on(t.seq), index('map_entries_map').on(t.map)]
)

/** Every other top-level setting of the profile, one row per key: `id` is the key. */
export const settings = gym.table('settings', synced(), bySeq('settings_seq'))
