CREATE TABLE "nutrition"."food_notes" (
	"user_id" uuid NOT NULL,
	"food_id" uuid NOT NULL,
	"note" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "food_notes_user_id_food_id_pk" PRIMARY KEY("user_id","food_id")
);
--> statement-breakpoint
CREATE TABLE "nutrition"."food_pictures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"food_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"file" jsonb NOT NULL,
	"poster" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nutrition"."foods" ADD COLUMN "copy_of" uuid;--> statement-breakpoint
ALTER TABLE "nutrition"."food_notes" ADD CONSTRAINT "food_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nutrition"."food_pictures" ADD CONSTRAINT "food_pictures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "food_pictures_uq" ON "nutrition"."food_pictures" USING btree ("user_id","food_id","hash");