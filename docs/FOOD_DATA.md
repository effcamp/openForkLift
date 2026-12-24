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
  Requests send `OFF_USER_AGENT` (set a contact address), time out after `OFF_TIMEOUT_MS`, and misses are
  cached for 10 minutes. Found products are stored in the catalogue with their attribution.
- **Limits**: their [API page](https://openfoodfacts.github.io/openfoodfacts-server/api/) allows 15 product reads
  and 10 searches a minute per IP address (read on 2026-12-23), and may ban an address that asks for more.
  That address is the server's, so everyone on it shares the limit. The server counts (`ProviderThrottle`): a request
  too many waits up to 6 seconds for its turn, and past that the app says so. What is being put away in the pantry waits
  on the phone and is sent again. The count starts anew when the server restarts.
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
- Values per 100 are used. kcal derived from kJ and sodium derived from salt are flagged `derived`.

### Per 100 g or per 100 ml, and servings in ml

A label can give the pack in grams and the serving in ml ("1/2 cup (125 ml)" on a 540 g can). Open Food Facts works the
values per 100 out from the serving's when a person typed those, and divides by the serving's number whatever its unit is, so what
it calls "per 100 g" is then per 100 ml. `modules/sources/serving.ts` sorts that out:

- **A serving keeps the unit the label gives.** A label that gives both ("2 tbsp (30 ml / 32 g)") says what the food weighs: its density.
- **Values typed per serving of a serving in ml** are per 100 ml, also for a pack in grams. Hummus, 80 kcal in 30 ml, is 267 kcal per
  100 ml. Before, 30 "g" of it was right and 100 g on a scale was not.
- **Values typed per 100 g** are per 100 g, also with a serving in ml. A can with 90 kcal per 100 g and a serving of 125 ml: 100 g on a
  scale was right, and the serving, taken as 125 g, was not. That serving can be used once somebody says what it weighs
  ([design/FOOD_DETAILS.md](design/FOOD_DETAILS.md#what-a-cup-of-it-weighs)).

Foods stored before that are put right once per database (`jobs/import/fix-servings.ts`, the run `fix/off-serving-units` in
`food_catalogue.import_runs`), in the background when the API starts: the label's text, the serving's size and the values that are
stored are enough to do it. On the Canadian products it changes about 560 of 113,000 rows, and 71 end up other than a new import would have
them (packs of "1 litre" or in fl oz, whose text is not stored); those are right with their next change at Open Food Facts.

- **What was logged is not touched.** Entries, recipes and saved meals have copies of their own. A recipe that is saved again keeps
  the numbers it shows; to have a portion by the new size, take the food out, save, and add it again.
- **A food in use keeps what its values are per** (`modules/foods/inUse.ts`), in the repair and in later imports: one that was logged, is
  in a recipe or a saved meal, or has a portion of somebody's own. Else "150 g" in a recipe would be of a food that takes no grams any more. Its
  portion is right then and its grams are only about right, as they were; *Correct it* puts one right.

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
