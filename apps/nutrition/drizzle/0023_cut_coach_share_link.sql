-- The coach share link (/share, scope coach:read) is cut. Tokens made only for it can no longer
-- reach anything, so they go; a token that also had other scopes keeps those.
-- Forward only.
DELETE FROM "api_tokens" WHERE "scopes" ? 'coach:read' AND jsonb_array_length("scopes") = 1;
--> statement-breakpoint
UPDATE "api_tokens" SET "scopes" = "scopes" - 'coach:read' WHERE "scopes" ? 'coach:read';
--> statement-breakpoint
UPDATE "pair_codes" SET "scopes" = "scopes" - 'coach:read' WHERE "scopes" ? 'coach:read';
