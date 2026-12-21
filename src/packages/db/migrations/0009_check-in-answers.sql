-- The check-in before a workout keeps every answer with high = good (#487): "sore" becomes "fresh" and "stress" becomes
-- "calm", each 6 minus what it was. newDayForm() in records.ts does the same to what comes in from here on. A row that has
-- neither stays as it is, so running this again would change nothing.
-- Like any write of records it takes the profile's lock first (sync.ts lockProfile), and gives each row its next version
-- and place in the sequence, so every device pulls it. "edited_at" stays: this is no edit, and must not beat one.
SELECT pg_advisory_xact_lock(hashtext('forklift.gym.profile'));--> statement-breakpoint
UPDATE "gym"."day_forms" SET
  "data" =
    CASE WHEN "data" -> 'sore' IN ('1', '2', '3', '4', '5')
      THEN jsonb_build_object('fresh', 6 - ("data" ->> 'sore')::numeric::int) ELSE '{}' END
    || CASE WHEN "data" -> 'stress' IN ('1', '2', '3', '4', '5')
      THEN jsonb_build_object('calm', 6 - ("data" ->> 'stress')::numeric::int) ELSE '{}' END
    || ("data" - 'sore' - 'stress'),
  "version" = "version" + 1,
  "seq" = nextval('core.change_seq'),
  "updated_at" = now()
WHERE jsonb_typeof("data") = 'object' AND "data" ?| array['sore', 'stress'];
