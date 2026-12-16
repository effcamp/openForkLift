CREATE TABLE "core"."usage_daily" (
	"day" date NOT NULL,
	"client" text NOT NULL,
	"screen" text NOT NULL,
	"name" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "usage_daily_day_client_screen_name_pk" PRIMARY KEY("day","client","screen","name")
);
