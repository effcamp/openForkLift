-- B6: USDA plain meat and fish without a carbohydrate value get a derived 0 (see fillKnownZeros).
-- Adds a key to rows that lack it; nothing is removed or overwritten, diary snapshots keep their values.
UPDATE "foods"
SET "nutrients" = "nutrients" || '{"carbohydrate": 0}'::jsonb,
    "nutrient_flags" = "nutrient_flags" || '{"carbohydrate": "derived"}'::jsonb
WHERE "source" = 'usda'
  AND "category" ~ '^(Poultry|Beef|Pork|Lamb, Veal, and Game|Finfish and Shellfish) Products$'
  AND NOT ("nutrients" ? 'carbohydrate')
  AND ("nutrients" ? 'protein');
