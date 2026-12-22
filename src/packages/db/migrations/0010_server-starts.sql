CREATE TABLE "core"."server_starts" (
	"id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cursor" bigint NOT NULL
);
