# Hidden exercises: one record per exercise or one per filter (#226)

Hiding is stored as synced map entries (`packages/core/exercise-hiding.ts`): `exHidden` per exercise
and `exHideRules` per filter ("every yoga exercise"). Every key is one `map_entry` record, so what a
hide costs to sync is how many keys it writes. Measured 2026-12-15 in a cloud container (4 cores,
Node 26, Postgres 19 from `pnpm dev:gym`), with a profile of 400 workouts.

## Storing every hidden exercise as its own record

| Hidden | Records | Pull (JSON) | Saved profile | Sync diff on every sync |
|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 | 0.5 ms |
| 109 (all yoga) | 109 | 12 KB | 4.7 KB | 0.6 ms |
| 3,000 | 3,000 | 330 KB | 129 KB | 3.1 ms |
| 5,600 (nearly all) | 5,600 | 616 KB | 241 KB | 6.2 ms |

Pushing them: the server writes each change in a transaction of its own and keeps an op row for each,
so 500 entries in one push took **792 ms** (1 entry: 12 ms) and at most 500 go per push. Hiding most
of the catalogue that way is about **12 pushes and ~9 s** of server time once, then 616 KB for
every new device and a few ms (more on a phone) at every sync from then on.

## As rules (what shipped)

A filter hidden at once is **one** record, plus one exception per favourite or used exercise it
skips. Hiding all 109 yoga exercises with one favourite among them wrote 2 records; checked in the
app, the server held `exHideRules:cat=yoga` and the exception. Hiding most of the catalogue by type
is about a dozen records. A search is still hidden exercise by exercise, since its matches are not a
filter that can be kept; searches return dozens, not thousands.
