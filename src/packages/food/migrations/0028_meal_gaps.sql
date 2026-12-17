CREATE TABLE "nutrition"."meal_gaps" (
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"meal_slot" text NOT NULL,
	"answer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meal_gaps_user_id_date_meal_slot_pk" PRIMARY KEY("user_id","date","meal_slot")
);
--> statement-breakpoint
ALTER TABLE "nutrition"."meal_gaps" ADD CONSTRAINT "meal_gaps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "nutrition"."users"("id") ON DELETE cascade ON UPDATE no action;