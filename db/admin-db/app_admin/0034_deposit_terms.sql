-- 0034_deposit_terms.sql — a deposit can be asked for up to 5 years (KJ, 30 Dec 2026).
--
-- The answers to "For how long?" stopped at 24 months, while the product's own limit is 60. Staff can still change them in
-- Setup > Products, one answer per line. The app reads "9 months" and "3 years" as months, and shows many short answers as a grid.
--
-- Deploy the app first: an older one sends every deposit to the bank as 12 months, whatever was picked.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

DO $do$
DECLARE p catalog.product; n jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  SELECT * INTO p FROM catalog.product WHERE code = 'fixed_deposit';
  n := p.doc || jsonb_build_object('questions', (SELECT jsonb_agg(
         CASE WHEN q->>'key' = 'term_preference' AND q->'options' = '["3 months", "6 months", "12 months", "24 months", "Flexible"]'
              THEN q || '{"options": ["3 months", "6 months", "9 months", "1 year", "18 months", "2 years", "3 years", "4 years", "5 years", "Flexible"]}'
              ELSE q END ORDER BY i) FROM jsonb_array_elements(p.doc->'questions') WITH ORDINALITY x(q, i)));
  IF n IS NULL OR n = p.doc THEN RETURN; END IF;   -- staff changed the answers already
  PERFORM catalog._check_product(n);
  UPDATE catalog.product SET doc = n, version = version + 1, updated_at = clock_timestamp(), updated_by = NULL WHERE code = p.code;
  PERFORM catalog._publish(audit.record('catalog.product_saved', 'catalog', 'global',
    'A deposit can be asked for up to 5 years (migration 0034)', NULL,
    (SELECT jsonb_object_agg(code, version) FROM catalog.product)));
END $do$;
