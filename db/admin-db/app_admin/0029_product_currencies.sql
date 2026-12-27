-- 0029_product_currencies.sql — which currencies a product can be asked in (KJ, 27 Dec 2026).
--
-- "currencies" on a product, next to its limits. The app shows them in a list beside the amount, starting on the one of
-- the client's country. Limits stay in rupees: the app and its database convert at the day's rate, and leave out a
-- currency without a recent one. A product that says nothing is in rupees only, so loans stay as they are.
--
--  * Only for a product with an amount question. A price split (vehicle, home) counts in rupees.
--  * Savings and investments get MUR, USD, EUR and GBP. Their "In which currency?" question goes: it said one currency
--    while the amount next to it was sent in rupees.
--
-- The app must know "currencies" for this to do anything; an older one ignores it and stays in rupees.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

CREATE FUNCTION catalog._check_currencies(d jsonb, p_where text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE c jsonb := d->'currencies';
BEGIN
  IF c IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(c) <> 'array' OR jsonb_array_length(c) = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(c) x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' NOT IN ('MUR','USD','EUR','GBP','ZAR'))
     OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(c) x) <> jsonb_array_length(c) THEN
    PERFORM catalog._fail(p_where, 'choose at least one currency, each once: MUR, USD, EUR, GBP or ZAR');
  END IF;
  IF c <> '["MUR"]' AND (NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'questions') q WHERE q->>'type' = 'amount')
                      OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'questions') q WHERE q->>'type' = 'financing')) THEN
    PERFORM catalog._fail(p_where, 'only MUR works here: other currencies need an amount question, and no price split');
  END IF;
END $$;

DO $do$
DECLARE
  d text := pg_get_functiondef('catalog._check_product(jsonb)'::regprocedure);
  a constant text := $a$    PERFORM catalog._fail(w, 'a product asks 1 to 30 questions');
  END IF;$a$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION '0029: anchor not found exactly once'; END IF;
  EXECUTE replace(d, a, a || $b$
  PERFORM catalog._check_currencies(d, w);$b$);
END $do$;

DO $do$
DECLARE p catalog.product; n jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  FOR p IN SELECT * FROM catalog.product WHERE code IN ('fixed_deposit','savings_account','savings_plan','investment_account',
                                                        'equities','unit_trust','government_bonds','offshore_investment') LOOP
    n := p.doc || '{"currencies": ["MUR", "USD", "EUR", "GBP"]}' || jsonb_build_object('questions',
      (SELECT jsonb_agg(CASE WHEN q->>'subtext' = 'Amount in MUR equivalent' THEN q || '{"subtext": "Amount in MUR"}' ELSE q END ORDER BY i)
         FROM jsonb_array_elements(p.doc->'questions') WITH ORDINALITY x(q, i) WHERE q->>'key' <> 'currency'));
    -- Staff may have rebuilt its questions: one that asks no amount stays in rupees.
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(n->'questions') q WHERE q->>'type' = 'amount')
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(n->'questions') q WHERE q->>'type' = 'financing');
    PERFORM catalog._check_product(n);
    UPDATE catalog.product SET doc = n, version = version + 1, updated_at = clock_timestamp(), updated_by = NULL WHERE code = p.code;
  END LOOP;
  PERFORM catalog._publish(audit.record('catalog.product_saved', 'catalog', 'global',
    'Savings and investments can be asked for in MUR, USD, EUR and GBP (migration 0029)', NULL,
    (SELECT jsonb_object_agg(code, version) FROM catalog.product)));
END $do$;
