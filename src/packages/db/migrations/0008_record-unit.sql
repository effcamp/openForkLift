ALTER TABLE "gym"."day_forms" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "core"."day_notes" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."equipment_profiles" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."exercises" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."gym_cards" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."map_entries" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."measurements" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."programmes" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."routines" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."settings" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."weigh_ins" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "gym"."workouts" ADD COLUMN "unit" text;--> statement-breakpoint
-- What is there already is in the unit the profile is in.
UPDATE "gym"."day_forms" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "core"."day_notes" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."equipment_profiles" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."exercises" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."gym_cards" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."map_entries" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."measurements" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."programmes" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."routines" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."settings" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."weigh_ins" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);--> statement-breakpoint
UPDATE "gym"."workouts" SET "unit" = (SELECT "data" #>> '{}' FROM "gym"."settings" WHERE "id" = 'unit' AND "deleted_at" IS NULL);
