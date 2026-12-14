# Wave 3: one app

_Started 2026-12-14. Tracks [#57](https://github.com/effcamp/openForkLift/issues/57) (Planned: Wave 3).
Builds on [WAVE2_DESIGN.md](WAVE2_DESIGN.md), whose "Where Wave 3 ends up" is the target._

0.1.0 ships only the merged app: one Postgres, one API at one origin with one login, the gym app as
the shell with the food screens in it, and the JSON files gone through a one-time import. Wave 3
gets there in four steps, each a series of small PRs that each leave `main` working:

1. **One Postgres.** The shared database package, the `core` and `gym` schemas, the one-time
   import of the gym's JSON files, and per-record sync on top (WAVE2_DESIGN.md, piece 3).
2. **One API at one origin** with the one login: nutrition's handlers join the gym's, its tables
   move into a `nutrition` schema of the same database, and the login moves into `core`.
3. **The gym app as the shell.** The food screens are ported area by area; Next.js and
   nutrition's WebView shell are retired.
4. **Two or three images**, with the nginx web image as the gateway.

## The database package (`packages/db`)

TypeScript, run by Node as it is (type stripping, erasable syntax only), with Drizzle ORM and
postgres.js. Migrations come from `pnpm --filter @forklift/db db:generate` (drizzle-kit) and only
roll forward: a bad one is fixed by the next. Their journal is `drizzle.forklift_migrations`,
beside nutrition's own `drizzle.__drizzle_migrations` while both still run against one database.

- **`core`**: what belongs to no single domain. Now the day note and `core.change_seq`, the
  sequence every synced write takes its place from; in step 2 the owner and the sessions.
- **`gym`**: the training profile, one table per kind of record.
- **`nutrition`**: step 2. Until then nutrition keeps its tables where they are.

One owner per server, so no table has a user column.

### The gym profile as records

The app keeps one profile document. The server keeps it as records (`src/records.ts`, no
dependencies, so the app's outbox uses the same file):

| Kind | From the document | Id | Table |
|---|---|---|---|
| workout | `workouts[]` | its `id` | `gym.workouts` (+ `date`, `exercise_ids`) |
| routine | `routines[]` | its `id` | `gym.routines` |
| exercise | `customEx[]` | its `id` | `gym.exercises` |
| weigh_in | `bodyweight[]` | `<day>` or `<day>\|<t>` | `gym.weigh_ins` (+ `date`, `weight`) |
| measurement | `measurements[]` | `<day>` or `<day>\|<t>` | `gym.measurements` (+ `date`) |
| gym_card | `gymCards[]` | its `id` | `gym.gym_cards` |
| equipment_profile | `equipProfiles[]` | its `id` | `gym.equipment_profiles` |
| programme | `programmes{}` | the key | `gym.programmes` |
| day_form | `dayForm{}` | the date | `gym.day_forms` (+ `date`) |
| day_note | `dayNotes{}` | the date | `core.day_notes` (+ `date`, `tag`) |
| map_entry | each key of `exWeights`, `plates`, `loadKind` and the other keyed maps | `<map>:<key>` | `gym.map_entries` (+ `map`, `key`) |
| setting | every other top-level key | the key | `gym.settings` |

The running workout (`active`) stays on the device until it is finished, and `_rev` belongs to
the old document sync. Every table has the same bookkeeping: `version` (the record's own write
count, which a device sends back as the version it last saw), `seq` (from `core.change_seq`, so a
device asks for everything past the `seq` it has), `ord` (the item's place in its list),
`updated_at`, `deleted_at` (a tombstone, kept so the deletion reaches every device) and `data`
(the record as the app knows it). The lifted columns are rewritten from `data` on every write.

### The one-time import

`importProfile(db, S)` writes a profile document as records, in one transaction, and only into
an empty profile, so running it twice is harmless. The gym API runs it on start-up from its
`state-<uid>.json`, and a device whose server has no records yet sends its own copy.
