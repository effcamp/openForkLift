ALTER TABLE "nutrition"."recipe_ingredients" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Added by hand: the ingredients there are were written when their recipe was last saved.
UPDATE "nutrition"."recipe_ingredients" i SET "created_at" = r."updated_at" FROM "nutrition"."recipes" r WHERE r."id" = i."recipe_id";
