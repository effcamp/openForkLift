CREATE SCHEMA "core";
--> statement-breakpoint
CREATE SCHEMA "gym";
--> statement-breakpoint
CREATE SEQUENCE "core"."change_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "gym"."day_forms" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"date" date
);
--> statement-breakpoint
CREATE TABLE "core"."day_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"date" date,
	"tag" text
);
--> statement-breakpoint
CREATE TABLE "gym"."equipment_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."exercises" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."gym_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."map_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"map" text NOT NULL,
	"key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gym"."measurements" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"date" date
);
--> statement-breakpoint
CREATE TABLE "gym"."programmes" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."routines" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."settings" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "gym"."weigh_ins" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"date" date,
	"weight" double precision
);
--> statement-breakpoint
CREATE TABLE "gym"."workouts" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint DEFAULT nextval('core.change_seq') NOT NULL,
	"ord" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"data" jsonb,
	"date" date,
	"exercise_ids" text[]
);
--> statement-breakpoint
CREATE INDEX "day_forms_seq" ON "gym"."day_forms" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "day_notes_seq" ON "core"."day_notes" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "equipment_profiles_seq" ON "gym"."equipment_profiles" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "exercises_seq" ON "gym"."exercises" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "gym_cards_seq" ON "gym"."gym_cards" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "map_entries_seq" ON "gym"."map_entries" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "map_entries_map" ON "gym"."map_entries" USING btree ("map");--> statement-breakpoint
CREATE INDEX "measurements_seq" ON "gym"."measurements" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "measurements_date" ON "gym"."measurements" USING btree ("date");--> statement-breakpoint
CREATE INDEX "programmes_seq" ON "gym"."programmes" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "routines_seq" ON "gym"."routines" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "settings_seq" ON "gym"."settings" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "weigh_ins_seq" ON "gym"."weigh_ins" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "weigh_ins_date" ON "gym"."weigh_ins" USING btree ("date");--> statement-breakpoint
CREATE INDEX "workouts_seq" ON "gym"."workouts" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "workouts_date" ON "gym"."workouts" USING btree ("date");