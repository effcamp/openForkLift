-- Wave 1 cuts (FEATURES.md): the fasting timer, the meal split, allergens and the Swiss and Taiwan
-- food databases. None of them had a table or column of their own, so this only clears their data.
-- Forward only: nothing here can be undone, and nothing needs to be.

-- settings the app no longer reads
UPDATE "users" SET "settings" = "settings" - 'fasting' - 'mealSplit' - 'allergens'
  WHERE "settings" ?| array['fasting', 'mealSplit', 'allergens'];
--> statement-breakpoint
-- the fasting card's place on Today
UPDATE "users" SET "settings" = jsonb_set("settings", '{today,order}', ("settings" -> 'today' -> 'order') - 'fasting')
  WHERE jsonb_typeof("settings" -> 'today' -> 'order') = 'array' AND ("settings" -> 'today' -> 'order') ? 'fasting';
--> statement-breakpoint
UPDATE "users" SET "settings" = jsonb_set("settings", '{today,hidden}', ("settings" -> 'today' -> 'hidden') - 'fasting')
  WHERE jsonb_typeof("settings" -> 'today' -> 'hidden') = 'array' AND ("settings" -> 'today' -> 'hidden') ? 'fasting';
--> statement-breakpoint
-- allergens and traces Open Food Facts gave a product; Nutri-Score and NOVA stay
UPDATE "foods" SET "scores" = "scores" - 'allergens' - 'traces'
  WHERE "scores" ?| array['allergens', 'traces'];
--> statement-breakpoint
-- foods from the regional databases. Diary entries and recipe ingredients keep their own snapshot
-- (their food_id goes to null); favourites, own portions and barcodes of these foods go with them.
DELETE FROM "foods" WHERE "source" IN ('swiss', 'tfda');
--> statement-breakpoint
DELETE FROM "import_runs" WHERE "source" IN ('swiss', 'swiss-names', 'tfda');
