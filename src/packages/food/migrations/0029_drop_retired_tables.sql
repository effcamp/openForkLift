-- The tables of features ForkLift cut (#244), and the two columns that pointed at them. Nothing has read
-- or written them since 0.5.0. Forward only.
-- Edited by hand: drizzle-kit drops the tables first, with CASCADE, and then fails on the foreign keys
-- that went with them. Columns first, then each table after the ones that point at it, and no CASCADE:
-- something unexpected that still uses a table stops the migration instead of going with it.
ALTER TABLE "nutrition"."diary_entries" DROP COLUMN "import_id", DROP COLUMN "ai_analysis_id";--> statement-breakpoint
ALTER TABLE "nutrition"."body_weights" DROP COLUMN "import_id";--> statement-breakpoint
DROP TABLE "nutrition"."pair_codes";--> statement-breakpoint
DROP TABLE "nutrition"."api_tokens";--> statement-breakpoint
DROP TABLE "nutrition"."sessions";--> statement-breakpoint
DROP TABLE "nutrition"."invites";--> statement-breakpoint
DROP TABLE "nutrition"."user_imports";--> statement-breakpoint
DROP TABLE "nutrition"."opengym_links";--> statement-breakpoint
DROP TABLE "nutrition"."ai_analyses";--> statement-breakpoint
DROP TABLE "nutrition"."push_subscriptions";--> statement-breakpoint
DROP TABLE "nutrition"."app_config";
