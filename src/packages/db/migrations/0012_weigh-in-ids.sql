CREATE TABLE "core"."record_moves" (
	"id" text PRIMARY KEY NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"was" jsonb
);
