-- What only sync.push and sync.pull used (docs/design/SYNC.md): the answers a retried push got again, and
-- each record's number of writes. Neither held anything of the profile. Forward only.
DROP TABLE "core"."sync_ops";--> statement-breakpoint
ALTER TABLE "gym"."day_forms" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "core"."day_notes" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."equipment_profiles" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."exercises" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."gym_cards" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."map_entries" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."measurements" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."programmes" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."routines" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."settings" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."weigh_ins" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "gym"."workouts" DROP COLUMN "version";