ALTER TABLE "opengym_links" ADD COLUMN "workouts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "opengym_links" ADD COLUMN "plan" jsonb DEFAULT '{}'::jsonb NOT NULL;