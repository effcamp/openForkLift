ALTER TABLE "nutrition"."foods" ADD COLUMN "same_as" text;--> statement-breakpoint
ALTER TABLE "nutrition"."foods" ADD COLUMN "popularity" real DEFAULT 0 NOT NULL;