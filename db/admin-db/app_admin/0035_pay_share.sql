-- 0035_pay_share.sql — the most of a client's pay their loans may take, for each product (KJ, 31 Dec 2026).
-- The app sorts offers into "Fits my pay" and the rest with it (0036), and the page of a product shows it. An example, not a
-- decision: it blocks nothing, and each bank has its own limit. Without one a product is not checked against the pay.
--
--  * Home loans: 50, the most the Bank of Mauritius allows.
--  * Other loans to a person: 40, Ficium's own choice. Staff can change it in Products.
--  * Business loans: none. The business repays them, not a salary.
--
-- Raising it needs a second admin: more clients would then read that a loan fits.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

DO $do$
DECLARE e record; d text; p catalog.product;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  FOR e IN SELECT * FROM (VALUES
    ('catalog._check_product(jsonb)', $a$    PERFORM catalog._fail(w, 'the example rate must be from 0.1 to 60');
  END IF;$a$, $b$    PERFORM catalog._fail(w, 'the example rate must be from 0.1 to 60');
  END IF;
  IF d ? 'maxPaySharePct' THEN PERFORM catalog._int(d, 'maxPaySharePct', 10, 100, w); END IF;$b$),
    ('catalog._needs_approval(jsonb,jsonb)', $a$    OR (p_new->>'maxTerm')::numeric   > (p_old->>'maxTerm')::numeric)$a$, $b$    OR (p_new->>'maxTerm')::numeric   > (p_old->>'maxTerm')::numeric
    OR coalesce((p_new->>'maxPaySharePct')::numeric, 0) > coalesce((p_old->>'maxPaySharePct')::numeric, 0))$b$)) v(f, was, becomes) LOOP
    d := pg_get_functiondef(e.f::regprocedure);
    IF length(d) - length(replace(d, e.was, '')) <> length(e.was) THEN RAISE EXCEPTION '0035: % is not as expected', e.f; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;

  FOR p IN SELECT * FROM catalog.product WHERE doc->>'productType' IN ('mortgage', 'personal_loan', 'leasing') LOOP
    p.doc := p.doc || jsonb_build_object('maxPaySharePct', CASE WHEN p.doc->>'productType' = 'mortgage' THEN 50 ELSE 40 END);
    PERFORM catalog._check_product(p.doc);
    UPDATE catalog.product SET doc = p.doc, version = version + 1, updated_at = clock_timestamp(), updated_by = NULL WHERE code = p.code;
  END LOOP;
  PERFORM catalog._publish(audit.record('catalog.product_saved', 'catalog', 'global',
    'The most of the pay that loans may take: 50% for home loans, 40% for other loans to a person (migration 0035)', NULL,
    (SELECT jsonb_object_agg(code, version) FROM catalog.product)));
END $do$;
