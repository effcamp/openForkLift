# Data sources and licensing

The commands below are for a development checkout: `pnpm with-env nutrition -- pnpm import:usda <file>`
(docs/ENV.md). On a server the same jobs are in the API's image, as `import-usda`, `import-off`,
`import-csv` and `import-dsld`: `docker compose exec api node /opt/forklift-nutrition/tools/import-usda.mjs
/data/<file>`.

Every catalogue record keeps: provider, provider record id, barcode and aliases, brand, name, category,
serving information, nutrients with units and per-nutrient quality flags, licence id, attribution text,
source URL, image URL and image licence, import time, import run, source update time, completeness and quality
flags (`no_nutrition_data`, `per_serving_only`, `energy_inconsistent`). Records are never merged because their
names look alike; duplicate candidates (same barcode across sources, or same normalised name + brand with
energy within 10 %) can be linked (`duplicate_of`).

| Source | Use | Licence | In this repo |
| --- | --- | --- | --- |
| Open Food Facts | packaged foods, barcodes | data ODbL 1.0, images CC BY-SA 3.0 | test fixtures only |
| USDA FoodData Central | generic foods, detailed nutrients | public domain / CC0 | Foundation Foods 2026-04 (`catalogue/foods/`) |
| Your own food tables (CSV) | regional foods, a national table, a canteen menu | whatever licence the table has: only import what you may share with your users | none; `pnpm import:csv` |
| NIH Dietary Supplement Label Database | supplement labels | US government work, public domain | 14 labels (`catalogue/foods/dsld/`) |
| Community contributions | missing products | stored on your server | none |

## Open Food Facts

- **Live**: barcode lookups (after the local catalogue misses) and explicit "Search Open Food Facts".
  Requests send `OFF_USER_AGENT` (set a contact address), stay below 100 product reads and 10 searches per
  minute (enforced client side), time out after `OFF_TIMEOUT_MS`, and misses are cached for 10 minutes.
  Found products are stored in the catalogue with their attribution.
- **Bulk**: download `openfoodfacts-products.jsonl.gz` from https://world.openfoodfacts.org/data and filter:
  `pnpm import:off ./imports/openfoodfacts-products.jsonl.gz --country=switzerland`.
- **Licence duties**: ODbL requires attribution (shown on every product) and that a *publicly distributed*
  derived database is shared under ODbL. Product photos are CC BY-SA and load from OFF's servers; the app shows
  the image licence next to the photo.
- Values per 100 g are used; liquids are detected from the package unit and stored per 100 ml. kcal derived
  from kJ and sodium derived from salt are flagged `derived`.

## USDA FoodData Central

- Bulk JSON downloads from https://fdc.nal.usda.gov/download-datasets (Foundation, SR Legacy, Survey/FNDDS,
  Branded). The importer streams the file, so the multi-GB Branded download works in constant memory:
  `pnpm import:usda ./imports/FoodData_Central_sr_legacy_food_json_2018-04.json`.
- Optional live search with a free API key (`USDA_ENABLED=true`, `USDA_API_KEY`).
- Nutrient ids are mapped in `src/packages/food/modules/sources/usda.ts`; energy prefers 1008, then the Atwater values.
  Densities come only from measured volume portions ("1 cup = 244 g").

## Your own food tables (CSV)

For foods no other source has (regional dishes, a national composition table under an open licence), import
a CSV: one food per row and a header row.

```sh
pnpm import:csv ./foods.csv --name="Indian Food Composition Tables 2017" --license=CC-BY-4.0 \
  --id=ifct --attribution="National Institute of Nutrition, Hyderabad" --url=https://www.nin.res.in
pnpm import:csv ./foods.csv --name=... --license=... --dry-run   # what would happen, nothing written
pnpm import:csv --delete --id=ifct                               # the whole table out again
```

- Columns are found by their header, loosely ("Energy (kcal)", `energy_kcal` and "Calories" are one column):
  `name` (required; also `food`, `description`), `id` (keeps a food the same food when you import again;
  without it the name is the key), `brand`, `category`, `barcode`, `serving` (grams of one serving) with
  `serving_name`, energy in kcal or kJ, `protein`, `carbs`, `fat`, `saturated_fat`, `sugars`, `fibre`, `salt`
  (turned into sodium) and any nutrient under its code from `src/packages/food/lib/nutrients/registry.ts` (`sodium`,
  `iron`, `vitamin_c`, ...), in that nutrient's unit (mg for sodium and most minerals).
- Values are per 100 g. `--per=ml` makes them per 100 ml, `--per=serving` per serving. Commas, semicolons or
  tabs between fields; with semicolons or tabs a decimal comma works too. `tr` is a trace; an empty cell stays
  unknown. Without energy, it is worked out from protein, carbs and fat (4/4/9) and marked as calculated.
- Every food carries the table's name, licence and attribution; Rerunning
  updates the same foods. Diary entries keep their numbers when a table is deleted.

## NIH DSLD

- In the app: "Search the NIH label database" and import a label. From the command line:
  `pnpm import:dsld --query="magnesium glycinate" --limit=25` or `--ids=…` or `--dir=<folder>`.
- US Supplement Facts declare vitamins and minerals as the nutrient amount, so mineral/vitamin rows are stored
  as declared elemental amounts. Non-nutrient ingredients keep their amount but do not add to nutrient totals.

## Refreshing datasets

1. Put the new file where the API container can read it (its data folder, `/data`).
2. Run the importer again. Records are updated in place by `(source, source_id)`; nothing is duplicated.
3. Check `food_catalogue.import_runs` for counts and errors. Diary history is unaffected (snapshots), and your
   favourites, servings and recipes keep their foods: a catalogue row's id comes from its source and source id
   ([design/FOOD_CATALOGUE.md](design/FOOD_CATALOGUE.md)).

## Commercial barcode APIs

`src/packages/food/modules/sources/registry.ts` exposes `registerCommercialProvider(name, factory)`. Implement the
`FoodSourceAdapter` interface (`lookupBarcode`), set `persistable: false` unless your contract allows storing
and showing results to other users, register it and set `COMMERCIAL_BARCODE_PROVIDER=<name>`. Non-persistable
results are logged from a snapshot without entering the shared catalogue. No commercial adapter ships with
ForkLift.
