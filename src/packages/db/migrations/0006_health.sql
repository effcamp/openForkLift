CREATE SCHEMA "health";
--> statement-breakpoint
CREATE TABLE "health"."cursors" (
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"stream" text NOT NULL,
	"cursor" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cursors_user_id_source_stream_pk" PRIMARY KEY("user_id","source","stream")
);
--> statement-breakpoint
CREATE TABLE "health"."records" (
	"user_id" text NOT NULL,
	"hc_id" text NOT NULL,
	"type" text NOT NULL,
	"origin" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone,
	"zone_offset" integer,
	"data" jsonb NOT NULL,
	"modified_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"source" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "records_user_id_hc_id_pk" PRIMARY KEY("user_id","hc_id")
);
--> statement-breakpoint
CREATE INDEX "records_type_start" ON "health"."records" USING btree ("user_id","type","start_at");