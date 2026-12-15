CREATE TABLE "core"."sync_ops" (
	"op_id" text PRIMARY KEY NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gym"."day_forms" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "core"."day_notes" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."equipment_profiles" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."exercises" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."gym_cards" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."map_entries" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."measurements" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."programmes" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."routines" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."settings" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."weigh_ins" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "gym"."workouts" ADD COLUMN "edited_at" bigint;