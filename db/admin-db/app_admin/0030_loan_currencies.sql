-- 0030_loan_currencies.sql — loans in the currency a client is paid in (KJ, 27 Dec 2026).
--
-- Three things per product, next to "currencies" (0029):
--  * A price split (home, vehicle, equipment) can be in another currency now: price, loan and deposit are all in it.
--  * "paidInOnly": another currency than rupees only for a client paid in it. For products that read the client's pay.
--  * "currencyNote": what a client reads when the loan is not in the currency of their pay. Without it the app uses its own.
--
-- Loans repaid in instalments get MUR, USD, EUR and GBP with paidInOnly. Cards and overdrafts stay in rupees.
--
-- Adding a currency to a product on offer, or lifting paidInOnly, takes a second admin: it opens the product to more, as
-- wider limits do. The app must know paidInOnly first; its database refuses what this doesn't allow.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

CREATE OR REPLACE FUNCTION catalog._check_currencies(d jsonb, p_where text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE c jsonb := d->'currencies';
BEGIN
  IF c IS NOT NULL AND (jsonb_typeof(c) <> 'array' OR jsonb_array_length(c) = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(c) x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' NOT IN ('MUR','USD','EUR','GBP','ZAR'))
     OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(c) x) <> jsonb_array_length(c)) THEN
    PERFORM catalog._fail(p_where, 'choose at least one currency, each once: MUR, USD, EUR, GBP or ZAR');
  END IF;
  IF c <> '["MUR"]' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'questions') q WHERE q->>'type' IN ('amount', 'financing')) THEN
    PERFORM catalog._fail(p_where, 'only MUR works here: other currencies need an amount question');
  END IF;
  IF d ? 'paidInOnly' AND jsonb_typeof(d->'paidInOnly') <> 'boolean' THEN
    PERFORM catalog._fail(p_where, 'paidInOnly is yes or no');
  END IF;
  IF (d->>'paidInOnly')::boolean AND d->>'productType' NOT IN ('personal_loan','mortgage','leasing','sme_loan','business_loan','credit_card','overdraft') THEN
    PERFORM catalog._fail(p_where, 'only a loan, a card or an overdraft asks what the client is paid in');
  END IF;
  -- A client paid in euros can always turn to rupees; without them, somebody paid in rupees could ask for nothing.
  IF (d->>'paidInOnly')::boolean AND NOT coalesce(c ? 'MUR', true) THEN
    PERFORM catalog._fail(p_where, 'keep MUR: a client paid in rupees could not ask for this');
  END IF;
  IF d ? 'currencyNote' AND (jsonb_typeof(d->'currencyNote') <> 'string' OR length(btrim(d->>'currencyNote')) NOT BETWEEN 1 AND 240) THEN
    PERFORM catalog._fail(p_where, 'the exchange rate warning can have up to 240 characters');
  END IF;
END $$;

/** The currencies a product takes, and whether it takes them from anyone. */
CREATE FUNCTION catalog._opens_currency(p_old jsonb, p_new jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT NOT coalesce(p_old->'currencies', '["MUR"]') @> coalesce(p_new->'currencies', '["MUR"]')
      OR (coalesce((p_old->>'paidInOnly')::boolean, false) AND NOT coalesce((p_new->>'paidInOnly')::boolean, false)
          AND coalesce(p_new->'currencies', '["MUR"]') <> '["MUR"]')
$$;

DO $do$
DECLARE
  d text := pg_get_functiondef('catalog._needs_approval(jsonb,jsonb)'::regprocedure);
  a constant text := $a$(p_new->>'minAmount')::numeric < (p_old->>'minAmount')::numeric$a$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION '0030: anchor not found exactly once'; END IF;
  EXECUTE replace(d, a, a || ' OR catalog._opens_currency(p_old, p_new)');
END $do$;

DO $do$
DECLARE p catalog.product; n jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  FOR p IN SELECT * FROM catalog.product WHERE doc->>'productType' IN ('personal_loan','mortgage','leasing','sme_loan','business_loan')
             AND NOT doc ? 'currencies' LOOP   -- staff may have chosen already
    n := p.doc || '{"currencies": ["MUR", "USD", "EUR", "GBP"], "paidInOnly": true}';
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(n->'questions') q WHERE q->>'type' IN ('amount', 'financing'));
    PERFORM catalog._check_product(n);
    UPDATE catalog.product SET doc = n, version = version + 1, updated_at = clock_timestamp(), updated_by = NULL WHERE code = p.code;
  END LOOP;
  PERFORM catalog._publish(audit.record('catalog.product_saved', 'catalog', 'global',
    'Loans can be asked for in the currency a client is paid in (migration 0030)', NULL,
    (SELECT jsonb_object_agg(code, version) FROM catalog.product)));
END $do$;
