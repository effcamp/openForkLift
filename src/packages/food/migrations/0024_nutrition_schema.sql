-- Every table moves from public into the one Postgres's `nutrition` schema (root docs/WAVE3.md).
-- Indexes, constraints and serial sequences move with their tables; pg_trgm stays in public.
-- A table already in `nutrition` is left where it is. Forward only.
CREATE SCHEMA IF NOT EXISTS "nutrition";
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_analyses','api_tokens','app_config','body_measurements','body_weights','check_ins','day_notes','diary_entries','favourite_foods','food_barcodes','foods','idempotency_keys','import_runs','invites','nutrition_targets','opengym_links','pair_codes','passkeys','push_subscriptions','recent_searches','recipe_ingredients','recipes','saved_meals','sessions','supplement_ingredients','supplement_intakes','supplements','user_imports','user_servings','user_supplements','users'] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA nutrition', t);
    END IF;
  END LOOP;
END $$;
