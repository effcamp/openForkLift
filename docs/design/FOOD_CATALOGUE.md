# The food catalogue and your own food data

The general food data (USDA FoodData Central, NIH DSLD labels, Open Food Facts lookups, CSV imports) is
reference data: it can be reimported, refreshed or dropped, and it is the same for everybody. Your diary,
recipes, saved meals, favourites, own servings, supplement stack and your own foods and supplements
(label scans included) are yours. Since migration 0026 (#253) they sit in different schemas of the one
Postgres:

| Schema | Holds |
| --- | --- |
| `food_catalogue` | `foods`, `food_barcodes`, `supplements`, `supplement_ingredients` of every source but `user`, and `import_runs` |
| `nutrition` | everything of yours, with your own foods in `own_foods`, `own_food_barcodes`, `own_supplements`, `own_supplement_ingredients` |

## One table to query, two places to keep it

`nutrition.foods` (and `food_barcodes`, `supplements`, `supplement_ingredients`) is a table partitioned by
`source`: rows with source `user` are stored in the `nutrition.own_*` partition, every other source in the
`food_catalogue` partition, which is the default one, so a new source (a Canadian Nutrient File import,
say) lands in the catalogue with no change. The code reads and writes the parent as before, search
ranks your foods and the catalogue's in one query, and Postgres puts each row in its place.

The partition key is part of every key: the primary keys are `(id, source)`, and a barcode or an
ingredient carries its food's or supplement's `source`.

## Ids that survive a reload

A catalogue row's id is `food_catalogue.stable_id(source, source_id)`, a name-based UUID (version 3)
that a trigger sets on insert. Reimporting a file updates rows in place by `(source, source_id)`, and
wiping the catalogue and loading it again gives every food back the id it had. Your links (diary
entries, favourites, servings, recipe ingredients, saved meals, stack, intakes) are therefore plain
uuids without foreign keys into the catalogue:

- with the catalogue empty, a list leaves out what it cannot find and the diary keeps its numbers
  (every entry holds a snapshot of the food);
- once the food is back, the link works again.

Deleting your own food or supplement removes what pointed at it in the same transaction, as the
foreign keys did before (`deleteContribution`, `deleteUserSupplement`).

Your own foods keep random ids: they are only ever in your data.

## Backups

A backup should hold the whole database, catalogue included (docs/SELF_HOSTING.md): 125,000 foods make
a file of 27 MB.

A backup without the catalogue's rows (`--exclude-table-data='food_catalogue.*'`) restores too, but not
all of it comes back. The API finds the catalogue empty and loads the bundled data again
(`loadMissing`) and the products of `OFF_COUNTRY`, under the same ids. An Open Food Facts product saved
from a scan is gone until it is looked up again: the diary and recipes keep their numbers, but a
favourite of it is left out of the list, and nothing fetches it by itself, since a link holds only an
id that can't be turned back into a barcode.

## The migration

0026 runs in the migrator's one transaction: it renames the old tables, copies every row into the
partitioned ones (the trigger gives catalogue rows their stable ids), rewrites your links and the food
ids inside snapshots and saved meals, then compares row counts and the number of links that resolve
before and after, and raises (rolling everything back) on any difference before it drops the old
tables. `test/integration/migration-0026.test.ts` runs it on a database shaped like a real one, on
PGlite and, with `FOOD_MIGRATION_TEST_URL`, on Postgres.

## Later

A separate database or service for the catalogue, if it becomes its own product, is a mechanical
step from here: detach the `food_catalogue` partitions and serve them from elsewhere.
