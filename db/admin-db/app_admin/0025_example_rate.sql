-- 0025_example_rate.sql — a yearly rate per product, used only to show what a loan might cost each month
-- (app migration 20261228090000_income_first reads it from the published catalogue). Optional: without one
-- the app uses 9. It is not a price and limits nothing, so it applies at once, like the wording.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

DO $do$
DECLARE
  d text := pg_get_functiondef('catalog._check_product(jsonb)'::regprocedure);
  a constant text := $a$  PERFORM catalog._int(d, 'typicalMaxFinancedPct', 1, 100, w);$a$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION '0025: anchor not found exactly once'; END IF;
  EXECUTE replace(d, a, a || $b$
  IF d ? 'exampleRatePct' AND (jsonb_typeof(d->'exampleRatePct') <> 'number' OR (d->>'exampleRatePct')::numeric NOT BETWEEN 0.1 AND 60) THEN
    PERFORM catalog._fail(w, 'the example rate must be from 0.1 to 60');
  END IF;$b$);
END $do$;
