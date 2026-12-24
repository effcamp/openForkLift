CREATE TABLE "nutrition"."food_names" (
	"user_id" uuid NOT NULL,
	"food_id" uuid NOT NULL,
	"names" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "food_names_user_id_food_id_pk" PRIMARY KEY("user_id","food_id")
);
--> statement-breakpoint
ALTER TABLE "nutrition"."food_names" ADD CONSTRAINT "food_names_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;