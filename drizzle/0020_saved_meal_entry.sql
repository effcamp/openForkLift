-- A diary entry remembers the saved meal it was logged from, so a meal plan can tell what is eaten.
ALTER TABLE "diary_entries" ADD COLUMN "saved_meal_id" uuid;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_saved_meal_id_saved_meals_id_fk" FOREIGN KEY ("saved_meal_id") REFERENCES "public"."saved_meals"("id") ON DELETE set null ON UPDATE no action;