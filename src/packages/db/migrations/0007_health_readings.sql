-- How many readings a record of many holds, their sum, the lowest and the highest; null for any other record.
-- Only [ms, value] pairs of numbers under 1e15 count, as in the queries of health-read.ts. PL/pgSQL, so that a record
-- without samples costs next to nothing: this runs once for every record there is.
CREATE FUNCTION "health"."readings_of"(data jsonb) RETURNS double precision[] LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
	list jsonb := coalesce(data->'samples', data->'deltas');
BEGIN
	IF list IS NULL OR jsonb_typeof(list) <> 'array' THEN RETURN NULL; END IF;
	RETURN (
		SELECT array[count(*), sum(v), min(v), max(v)]::double precision[]
		FROM (
			SELECT CASE WHEN jsonb_typeof(p->0) = 'number' AND jsonb_typeof(p->1) = 'number' THEN
				CASE WHEN abs((p->0)::double precision) < 1e15 AND abs((p->1)::double precision) < 1e15 THEN (p->1)::double precision END END AS v
			FROM jsonb_array_elements(list) p) s
		WHERE v IS NOT NULL HAVING count(*) > 0);
END
$$;
--> statement-breakpoint
ALTER TABLE "health"."records" ADD COLUMN "readings" double precision[] GENERATED ALWAYS AS (health.readings_of(data)) STORED;
