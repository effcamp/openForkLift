-- The general food data moves into its own schema, food_catalogue, apart from your own data (#253,
-- docs/design/FOOD_CATALOGUE.md). Forward only, in the migrator's one transaction: it checks its own
-- work before it drops anything, and any failed check rolls the whole upgrade back.
--
--  1. foods, food_barcodes, supplements and supplement_ingredients become tables partitioned by
--     `source`: source 'user' goes to nutrition.own_*, every other source to food_catalogue.*. The code
--     keeps reading and writing nutrition.foods etc., and Postgres routes each row.
--  2. A catalogue row's id becomes food_catalogue.stable_id(source, source_id), set by a trigger on
--     insert, so wiping and reseeding the catalogue gives every food back the same id. Existing
--     catalogue ids are rewritten to it, and so is every link to them from your data.
--  3. Links from your data to a food or supplement are plain uuids, no longer foreign keys: the
--     catalogue can then be emptied and reloaded without touching your diary.
--  4. import_runs moves to food_catalogue.
CREATE SCHEMA IF NOT EXISTS "food_catalogue";
--> statement-breakpoint

-- A name-based (version 3, MD5) UUID of "source:source_id" in a fixed namespace, the same one
-- test/unit/catalogue-id.test.ts computes with node:crypto.
CREATE FUNCTION "food_catalogue"."stable_id"(text, text) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $fn$
  SELECT (substr(h, 1, 12) || '3' || substr(h, 14, 3)
          || substr('89ab', (('x' || substr(h, 17, 1))::bit(4)::int & 3) + 1, 1)
          || substr(h, 18))::uuid
  FROM (SELECT md5(decode('6f0c6b0e3a8b4d1f9c2e5a7b8d9e0f12', 'hex') || convert_to($1 || ':' || $2, 'UTF8')) AS h) AS s
$fn$;
--> statement-breakpoint
CREATE FUNCTION "food_catalogue"."set_stable_id"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  NEW.id := food_catalogue.stable_id(NEW.source, NEW.source_id);
  RETURN NEW;
END
$fn$;
--> statement-breakpoint

ALTER TABLE "nutrition"."import_runs" SET SCHEMA "food_catalogue";
--> statement-breakpoint

-- Every foreign key that points at the four tables, whatever an older version named it.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    WHERE c.contype = 'f'
      AND c.confrelid IN ('nutrition.foods'::regclass, 'nutrition.supplements'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE "nutrition"."foods" RENAME TO "foods_unsplit";
--> statement-breakpoint
ALTER TABLE "nutrition"."food_barcodes" RENAME TO "food_barcodes_unsplit";
--> statement-breakpoint
ALTER TABLE "nutrition"."supplements" RENAME TO "supplements_unsplit";
--> statement-breakpoint
ALTER TABLE "nutrition"."supplement_ingredients" RENAME TO "supplement_ingredients_unsplit";
--> statement-breakpoint

-- Old id -> stable id of every catalogue row.
CREATE TABLE "nutrition"."catalogue_id_map" ("kind" text NOT NULL, "old_id" uuid NOT NULL, "new_id" uuid NOT NULL, PRIMARY KEY ("kind", "old_id"));
--> statement-breakpoint
INSERT INTO "nutrition"."catalogue_id_map"
  SELECT 'food', id, food_catalogue.stable_id(source, source_id) FROM nutrition.foods_unsplit WHERE source <> 'user'
  UNION ALL
  SELECT 'supplement', id, food_catalogue.stable_id(source, source_id) FROM nutrition.supplements_unsplit WHERE source <> 'user';
--> statement-breakpoint

-- What resolves today, to check against after the move.
CREATE TABLE "nutrition"."catalogue_link_counts" ("link" text PRIMARY KEY, "before" bigint NOT NULL, "after" bigint);
--> statement-breakpoint
INSERT INTO "nutrition"."catalogue_link_counts" ("link", "before") VALUES
  ('foods', (SELECT count(*) FROM nutrition.foods_unsplit)),
  ('food_barcodes', (SELECT count(*) FROM nutrition.food_barcodes_unsplit)),
  ('supplements', (SELECT count(*) FROM nutrition.supplements_unsplit)),
  ('supplement_ingredients', (SELECT count(*) FROM nutrition.supplement_ingredients_unsplit)),
  ('diary_entries', (SELECT count(*) FROM nutrition.diary_entries d JOIN nutrition.foods_unsplit f ON f.id = d.food_id)),
  ('favourite_foods', (SELECT count(*) FROM nutrition.favourite_foods x JOIN nutrition.foods_unsplit f ON f.id = x.food_id)),
  ('user_servings', (SELECT count(*) FROM nutrition.user_servings x JOIN nutrition.foods_unsplit f ON f.id = x.food_id)),
  ('recipe_ingredients', (SELECT count(*) FROM nutrition.recipe_ingredients x JOIN nutrition.foods_unsplit f ON f.id = x.food_id)),
  ('user_supplements', (SELECT count(*) FROM nutrition.user_supplements x JOIN nutrition.supplements_unsplit s ON s.id = x.supplement_id)),
  ('supplement_intakes', (SELECT count(*) FROM nutrition.supplement_intakes x JOIN nutrition.supplements_unsplit s ON s.id = x.supplement_id));
--> statement-breakpoint

-- The partitioned tables, column for column as before (food_barcodes and supplement_ingredients gain
-- `source`, their parent's).
CREATE TABLE "nutrition"."foods" (LIKE "nutrition"."foods_unsplit" INCLUDING DEFAULTS) PARTITION BY LIST ("source");
--> statement-breakpoint
CREATE TABLE "nutrition"."own_foods" PARTITION OF "nutrition"."foods" FOR VALUES IN ('user');
--> statement-breakpoint
CREATE TABLE "food_catalogue"."foods" PARTITION OF "nutrition"."foods" DEFAULT;
--> statement-breakpoint
CREATE TABLE "nutrition"."food_barcodes" ("barcode" text NOT NULL, "food_id" uuid NOT NULL, "source" text NOT NULL) PARTITION BY LIST ("source");
--> statement-breakpoint
CREATE TABLE "nutrition"."own_food_barcodes" PARTITION OF "nutrition"."food_barcodes" FOR VALUES IN ('user');
--> statement-breakpoint
CREATE TABLE "food_catalogue"."food_barcodes" PARTITION OF "nutrition"."food_barcodes" DEFAULT;
--> statement-breakpoint
CREATE TABLE "nutrition"."supplements" (LIKE "nutrition"."supplements_unsplit" INCLUDING DEFAULTS) PARTITION BY LIST ("source");
--> statement-breakpoint
CREATE TABLE "nutrition"."own_supplements" PARTITION OF "nutrition"."supplements" FOR VALUES IN ('user');
--> statement-breakpoint
CREATE TABLE "food_catalogue"."supplements" PARTITION OF "nutrition"."supplements" DEFAULT;
--> statement-breakpoint
CREATE TABLE "nutrition"."supplement_ingredients" (LIKE "nutrition"."supplement_ingredients_unsplit" INCLUDING DEFAULTS, "source" text NOT NULL) PARTITION BY LIST ("source");
--> statement-breakpoint
CREATE TABLE "nutrition"."own_supplement_ingredients" PARTITION OF "nutrition"."supplement_ingredients" FOR VALUES IN ('user');
--> statement-breakpoint
CREATE TABLE "food_catalogue"."supplement_ingredients" PARTITION OF "nutrition"."supplement_ingredients" DEFAULT;
--> statement-breakpoint
CREATE TRIGGER "foods_stable_id" BEFORE INSERT ON "food_catalogue"."foods" FOR EACH ROW EXECUTE FUNCTION "food_catalogue"."set_stable_id"();
--> statement-breakpoint
CREATE TRIGGER "supplements_stable_id" BEFORE INSERT ON "food_catalogue"."supplements" FOR EACH ROW EXECUTE FUNCTION "food_catalogue"."set_stable_id"();
--> statement-breakpoint

-- Copy. The triggers give the catalogue rows their stable ids on the way in.
INSERT INTO "nutrition"."foods" SELECT * FROM "nutrition"."foods_unsplit";
--> statement-breakpoint
INSERT INTO "nutrition"."food_barcodes" ("barcode", "food_id", "source")
  SELECT b.barcode, coalesce(m.new_id, b.food_id), f.source
  FROM nutrition.food_barcodes_unsplit b
  JOIN nutrition.foods_unsplit f ON f.id = b.food_id
  LEFT JOIN nutrition.catalogue_id_map m ON m.kind = 'food' AND m.old_id = b.food_id;
--> statement-breakpoint
INSERT INTO "nutrition"."supplements" SELECT * FROM "nutrition"."supplements_unsplit";
--> statement-breakpoint
INSERT INTO "nutrition"."supplement_ingredients"
  SELECT i.*, s.source FROM nutrition.supplement_ingredients_unsplit i JOIN nutrition.supplements_unsplit s ON s.id = i.supplement_id;
--> statement-breakpoint
UPDATE "nutrition"."supplement_ingredients" x SET "supplement_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'supplement' AND m.old_id = x.supplement_id;
--> statement-breakpoint
UPDATE "nutrition"."foods" x SET "duplicate_of" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id = x.duplicate_of;
--> statement-breakpoint

-- Your data's links, and the food id inside the copies it keeps.
UPDATE "nutrition"."diary_entries" x SET "food_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id = x.food_id;
--> statement-breakpoint
UPDATE "nutrition"."diary_entries" x SET "snapshot" = jsonb_set(x.snapshot, '{foodId}', to_jsonb(m.new_id::text))
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id::text = x.snapshot->>'foodId';
--> statement-breakpoint
UPDATE "nutrition"."favourite_foods" x SET "food_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id = x.food_id;
--> statement-breakpoint
UPDATE "nutrition"."user_servings" x SET "food_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id = x.food_id;
--> statement-breakpoint
UPDATE "nutrition"."recipe_ingredients" x SET "food_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id = x.food_id;
--> statement-breakpoint
UPDATE "nutrition"."recipe_ingredients" x SET "snapshot" = jsonb_set(x.snapshot, '{foodId}', to_jsonb(m.new_id::text))
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'food' AND m.old_id::text = x.snapshot->>'foodId';
--> statement-breakpoint
UPDATE "nutrition"."saved_meals" s SET "items" = (
  SELECT jsonb_agg(
           CASE WHEN m.new_id IS NULL THEN e.item
                ELSE jsonb_set(
                       jsonb_set(e.item, '{foodId}', to_jsonb(m.new_id::text)),
                       '{snapshot,foodId}', to_jsonb(m.new_id::text), false)
           END ORDER BY e.ord)
  FROM jsonb_array_elements(s.items) WITH ORDINALITY AS e(item, ord)
  LEFT JOIN nutrition.catalogue_id_map m ON m.kind = 'food' AND m.old_id::text = e.item->>'foodId')
WHERE jsonb_typeof(s.items) = 'array' AND jsonb_array_length(s.items) > 0;
--> statement-breakpoint
UPDATE "nutrition"."user_supplements" x SET "supplement_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'supplement' AND m.old_id = x.supplement_id;
--> statement-breakpoint
UPDATE "nutrition"."supplement_intakes" x SET "supplement_id" = m.new_id
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'supplement' AND m.old_id = x.supplement_id;
--> statement-breakpoint
UPDATE "nutrition"."supplement_intakes" x SET "snapshot" = jsonb_set(x.snapshot, '{supplementId}', to_jsonb(m.new_id::text))
  FROM nutrition.catalogue_id_map m WHERE m.kind = 'supplement' AND m.old_id::text = x.snapshot->>'supplementId';
--> statement-breakpoint

-- Check: every row arrived, nothing of yours sits in the catalogue, and every link that resolved still does.
UPDATE "nutrition"."catalogue_link_counts" SET "after" = CASE "link"
  WHEN 'foods' THEN (SELECT count(*) FROM nutrition.foods)
  WHEN 'food_barcodes' THEN (SELECT count(*) FROM nutrition.food_barcodes)
  WHEN 'supplements' THEN (SELECT count(*) FROM nutrition.supplements)
  WHEN 'supplement_ingredients' THEN (SELECT count(*) FROM nutrition.supplement_ingredients)
  WHEN 'diary_entries' THEN (SELECT count(*) FROM nutrition.diary_entries d JOIN nutrition.foods f ON f.id = d.food_id)
  WHEN 'favourite_foods' THEN (SELECT count(*) FROM nutrition.favourite_foods x JOIN nutrition.foods f ON f.id = x.food_id)
  WHEN 'user_servings' THEN (SELECT count(*) FROM nutrition.user_servings x JOIN nutrition.foods f ON f.id = x.food_id)
  WHEN 'recipe_ingredients' THEN (SELECT count(*) FROM nutrition.recipe_ingredients x JOIN nutrition.foods f ON f.id = x.food_id)
  WHEN 'user_supplements' THEN (SELECT count(*) FROM nutrition.user_supplements x JOIN nutrition.supplements s ON s.id = x.supplement_id)
  WHEN 'supplement_intakes' THEN (SELECT count(*) FROM nutrition.supplement_intakes x JOIN nutrition.supplements s ON s.id = x.supplement_id)
END;
--> statement-breakpoint
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(format('%s %s -> %s', link, before, after), ', ') INTO bad
  FROM nutrition.catalogue_link_counts WHERE after IS DISTINCT FROM before;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'food catalogue split: counts changed (%), nothing was changed', bad;
  END IF;
  IF EXISTS (SELECT 1 FROM food_catalogue.foods WHERE source = 'user')
     OR EXISTS (SELECT 1 FROM food_catalogue.supplements WHERE source = 'user')
     OR EXISTS (SELECT 1 FROM nutrition.own_foods WHERE source <> 'user')
     OR EXISTS (SELECT 1 FROM nutrition.own_supplements WHERE source <> 'user') THEN
    RAISE EXCEPTION 'food catalogue split: a row is in the wrong schema, nothing was changed';
  END IF;
  IF EXISTS (SELECT 1 FROM food_catalogue.foods WHERE id <> food_catalogue.stable_id(source, source_id))
     OR EXISTS (SELECT 1 FROM food_catalogue.supplements WHERE id <> food_catalogue.stable_id(source, source_id)) THEN
    RAISE EXCEPTION 'food catalogue split: a catalogue id is not its stable id, nothing was changed';
  END IF;
END $$;
--> statement-breakpoint

DROP TABLE "nutrition"."food_barcodes_unsplit";
--> statement-breakpoint
DROP TABLE "nutrition"."supplement_ingredients_unsplit";
--> statement-breakpoint
DROP TABLE "nutrition"."foods_unsplit";
--> statement-breakpoint
DROP TABLE "nutrition"."supplements_unsplit";
--> statement-breakpoint
DROP TABLE "nutrition"."catalogue_id_map";
--> statement-breakpoint
DROP TABLE "nutrition"."catalogue_link_counts";
--> statement-breakpoint

-- Keys and indexes, on the parents (each partition gets its own copy).
ALTER TABLE "nutrition"."foods" ADD CONSTRAINT "foods_id_source_pk" PRIMARY KEY ("id", "source");
--> statement-breakpoint
CREATE UNIQUE INDEX "foods_source_uq" ON "nutrition"."foods" USING btree ("source", "source_id");
--> statement-breakpoint
CREATE INDEX "foods_barcode_idx" ON "nutrition"."foods" USING btree ("barcode");
--> statement-breakpoint
CREATE INDEX "foods_status_idx" ON "nutrition"."foods" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "foods_search_trgm" ON "nutrition"."foods" USING gin ("search_text" gin_trgm_ops);
--> statement-breakpoint
ALTER TABLE "nutrition"."foods" ADD CONSTRAINT "foods_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "nutrition"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "nutrition"."foods" ADD CONSTRAINT "foods_import_run_id_import_runs_id_fk" FOREIGN KEY ("import_run_id") REFERENCES "food_catalogue"."import_runs"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "nutrition"."food_barcodes" ADD CONSTRAINT "food_barcodes_barcode_food_id_source_pk" PRIMARY KEY ("barcode", "food_id", "source");
--> statement-breakpoint
CREATE INDEX "food_barcodes_barcode_idx" ON "nutrition"."food_barcodes" USING btree ("barcode");
--> statement-breakpoint
ALTER TABLE "nutrition"."food_barcodes" ADD CONSTRAINT "food_barcodes_food_fk" FOREIGN KEY ("food_id", "source") REFERENCES "nutrition"."foods"("id", "source") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "nutrition"."supplements" ADD CONSTRAINT "supplements_id_source_pk" PRIMARY KEY ("id", "source");
--> statement-breakpoint
CREATE UNIQUE INDEX "supplements_source_uq" ON "nutrition"."supplements" USING btree ("source", "source_id");
--> statement-breakpoint
CREATE INDEX "supplements_barcode_idx" ON "nutrition"."supplements" USING btree ("barcode");
--> statement-breakpoint
CREATE INDEX "supplements_owner_idx" ON "nutrition"."supplements" USING btree ("owner_id");
--> statement-breakpoint
CREATE INDEX "supplements_search_trgm" ON "nutrition"."supplements" USING gin ("search_text" gin_trgm_ops);
--> statement-breakpoint
ALTER TABLE "nutrition"."supplements" ADD CONSTRAINT "supplements_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "nutrition"."supplement_ingredients" ADD CONSTRAINT "supplement_ingredients_id_source_pk" PRIMARY KEY ("id", "source");
--> statement-breakpoint
CREATE INDEX "supplement_ingredients_supp_idx" ON "nutrition"."supplement_ingredients" USING btree ("supplement_id");
--> statement-breakpoint
ALTER TABLE "nutrition"."supplement_ingredients" ADD CONSTRAINT "supplement_ingredients_supplement_fk" FOREIGN KEY ("supplement_id", "source") REFERENCES "nutrition"."supplements"("id", "source") ON DELETE cascade ON UPDATE no action;
