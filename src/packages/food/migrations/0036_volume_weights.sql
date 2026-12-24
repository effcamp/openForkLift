CREATE TABLE "nutrition"."volume_weights" (
	"user_id" uuid NOT NULL,
	"food_id" uuid NOT NULL,
	"amount" real NOT NULL,
	"unit" text NOT NULL,
	"grams" real NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "volume_weights_user_id_food_id_pk" PRIMARY KEY("user_id","food_id")
);
--> statement-breakpoint
ALTER TABLE "nutrition"."volume_weights" ADD CONSTRAINT "volume_weights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;