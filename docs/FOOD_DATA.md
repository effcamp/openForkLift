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
| USDA FoodData Central | generic foods, detailed nutrients | public domain / CC0 | Foundation Foods 2026-04, SR Legacy 2018-04, survey foods (FNDDS) 2024-10 (`catalogue/foods/`) |
| Canadian Nutrient File, Health Canada | generic foods as sold in Canada | Open Government Licence - Canada 2.0 | the 2026 edition, less what it copies from USDA (`catalogue/foods/`) |
| Your own food tables (CSV) | regional foods, a national table, a canteen menu | whatever licence the table has: only import what you may share with your users | none; `pnpm import:csv` |
| NIH Dietary Supplement Label Database | supplement labels | US government work, public domain | 14 labels (`catalogue/foods/dsld/`) |
| Community contributions | missing products | stored on your server | none |

## What ships with the server

`catalogue/foods/*.ndjson.gz` (under 2 MB) is in the API's image, about 16,000 foods. The API loads what
its database doesn't have yet each time it starts, in the background: all of it on a new server (4
seconds), and on an upgrade only the datasets the new version added. `food_catalogue.import_runs` has a
row for each. `NUTRITION_SEED_ON_START=0` turns it off; it also turns off `OFF_COUNTRY` below.

The files are made by one command from the published downloads (unzipped):

| Dataset | Download |
| --- | --- |
| Foundation, SR Legacy, Survey (FNDDS) | https://fdc.nal.usda.gov/download-datasets, the JSON files |
| Canadian Nutrient File, 2026 | https://open.canada.ca/data/en/dataset/1b6139bd-ed7e-4043-bc28-ff00e10f3109, "all files" |

```sh
cd src/packages/food
pnpm bundle:foods --foundation=<json> --sr=<json> --fndds=surveyDownload.json --fndds-version=2024-10-31 \
  --cnf=<folder of CSVs> --cnf-version=2026
```

It leaves out foods without energy, SR Legacy foods that have a complete Foundation edition (same NDB
number), and the Canadian foods whose source code says "no changes from USDA" when SR Legacy has the
food. A new edition gets a new file name, which is what makes servers load it; delete the old file. USDA
gives survey foods new ids in each edition, so the foods of the old one stay on servers that have them.

## Search with many sources

Foods that have the same name in several sources ("Bananas, raw", "Banana, raw") show once: `same_as` is
the name and brand without word order, plurals and filler words, set at import. Nothing is merged; the
best ranked copy is shown. The order is: what you log, then the plain form over fried or canned,
general foods over packaged products, names that start with what you typed, everyday forms ("raw",
"whole"), and for products how many people scan them. A brand in the search finds only products.
Misspelt matches are looked for only when the exact ones don't fill the page.

## Open Food Facts

- **Live**: barcode lookups (after the local catalogue misses) and explicit "Search Open Food Facts".
  Requests send `OFF_USER_AGENT` (set a contact address), stay below 100 product reads and 10 searches per
  minute (enforced client side), time out after `OFF_TIMEOUT_MS`, and misses are cached for 10 minutes.
  Found products are stored in the catalogue with their attribution.
- **A country's products on your server**: set `OFF_COUNTRY=canada` (any country, in English) in the
  server's `.env`. The API then reads Open Food Facts' daily CSV export in the background when it
  starts, and again when the last import is over 30 days old. It downloads about 1.6 GB, keeps only that
  country's products that have a barcode, a name, energy and the macros, and writes nothing else to disk.
  Canada is about 112,000 products: a minute of one core plus the download, and 160 MB in Postgres.
  Scans of those products then work when Open Food Facts is slow or down. A refresh rewrites only
  products that changed; a product Open Food Facts deleted stays.
- **By hand**: `pnpm import:off --country=canada` does the same once. It also takes a file or an https
  address, CSV or `openfoodfacts-products.jsonl.gz` (https://world.openfoodfacts.org/data).
- **Licence duties**: ODbL requires attribution (shown on every product) and that a *publicly distributed*
  derived database is shared under ODbL. Product photos are CC BY-SA and load from OFF's servers; the app shows
  the image licence next to the photo.
- Values per 100 g are used; liquids are detected from the package unit and stored per 100 ml. kcal derived
  from kJ and sodium derived from salt are flagged `derived`.

## Canadian Nutrient File

- Read by `src/packages/food/modules/sources/cnf.ts` from Health Canada's CSV tables. Its terms: name the source
  ("Canadian Nutrient File, Health Canada, 2026", shown on every food) and don't change the nutrient
  values, so they are stored unrounded.
- Servings are its measures ("250 ml", "1 slice"); density comes from the ones in ml.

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
