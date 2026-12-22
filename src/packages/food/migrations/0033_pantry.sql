CREATE TABLE "nutrition"."pantry_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"food_id" uuid,
	"barcode" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_up_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "nutrition"."pantry_items" ADD CONSTRAINT "pantry_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pantry_items_food_uq" ON "nutrition"."pantry_items" USING btree ("user_id","food_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pantry_items_barcode_uq" ON "nutrition"."pantry_items" USING btree ("user_id","barcode") WHERE "nutrition"."pantry_items"."food_id" is null;