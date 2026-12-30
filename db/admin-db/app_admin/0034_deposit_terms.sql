-- 0034_deposit_terms.sql — a deposit asks when interest is paid, and goes up to 60 months (KJ, 30 Dec 2026).
--
--  * New question before the length: "When do you want your interest?" (quarterly, half-yearly, yearly, at maturity).
--  * "For how long?" stopped at 24 months, while the product's own limit is 60. All lengths are in months.
-- Staff can still change both in Setup > Products, one answer per line. The app hides lengths shorter than one interest payment.
--
-- Deploy the app first: an older one sends every deposit to the bank as 12 months, whatever was picked.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

DO $do$
DECLARE p catalog.product; n jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  SELECT * INTO p FROM catalog.product WHERE code = 'fixed_deposit';
  -- Staff may have changed these already: then theirs stay.
  IF NOT coalesce(p.doc->'questions' @> '[{"key": "term_preference", "options": ["3 months", "6 months", "12 months", "24 months", "Flexible"]}]', false)
     OR p.doc->'questions' @> '[{"key": "interest_payment"}]' THEN RETURN; END IF;
  n := p.doc || jsonb_build_object('questions', (SELECT jsonb_agg(y.q ORDER BY x.i, y.part)
    FROM jsonb_array_elements(p.doc->'questions') WITH ORDINALITY x(q, i),
         LATERAL (SELECT 1 AS part, '{"key": "interest_payment", "question": "When do you want your interest?", "type": "select",
                                      "options": ["Quarterly", "Half-yearly", "Yearly", "At maturity"], "required": true}'::jsonb AS q
                   WHERE x.q->>'key' = 'term_preference'
                  UNION ALL
                  SELECT 2, CASE WHEN x.q->>'key' = 'term_preference'
                    THEN x.q || '{"options": ["3 months", "6 months", "9 months", "12 months", "18 months", "24 months", "36 months", "48 months", "60 months", "Flexible"]}'
                    ELSE x.q END) y));
  PERFORM catalog._check_product(n);
  UPDATE catalog.product SET doc = n, version = version + 1, updated_at = clock_timestamp(), updated_by = NULL WHERE code = p.code;
  PERFORM catalog._publish(audit.record('catalog.product_saved', 'catalog', 'global',
    'A deposit asks when interest is paid, and goes up to 60 months (migration 0034)', NULL,
    (SELECT jsonb_object_agg(code, version) FROM catalog.product)));
END $do$;
