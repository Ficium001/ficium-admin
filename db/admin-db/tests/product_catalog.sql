-- Exercises 0022_product_catalog and 0028_product_info: checks on products, their info pages and the quiz, what applies at once and what
-- takes a second admin, publishing to the outbox, delete and reorder rules, who may do what.
--
-- Run against a SCRATCH app_admin database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -v db=app_admin -f tests/product_catalog.sql
-- Every line of output is "t" or "ok   refused: ..."; any error stops the run.
\set ON_ERROR_STOP 1
\set QUIET 1
SELECT :'db' || '_owner' AS owner_role, :'db' || '_api' AS api_role \gset
SET ROLE :owner_role;
SELECT iam.bootstrap_super_admin('kj@ficium.net', 'KJ') AS kj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('pj@ficium.net', 'PJ') RETURNING id AS pj \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'pj', 'compliance');
INSERT INTO iam.admin_user (email, display_name) VALUES ('op@ficium.net', 'OP') RETURNING id AS op \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'op', 'operations');
RESET ROLE;

CREATE OR REPLACE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'EXPECTED FAILURE but succeeded: %', p_sql;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'EXPECTED FAILURE%' THEN RAISE; END IF;
  IF SQLERRM NOT ILIKE '%' || p_like || '%' THEN RAISE EXCEPTION 'wrong error for %: %', p_sql, SQLERRM; END IF;
  RETURN 'ok   refused: ' || SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text, text) TO PUBLIC;

SET ROLE :api_role;
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r0', NULL, 't') IS NOT NULL; COMMIT;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r0', NULL, 't') IS NOT NULL; COMMIT;
BEGIN; SELECT api.begin_session('sub-op', 'op@ficium.net', 'r0', NULL, 't') IS NOT NULL; COMMIT;

-- 1. The 14 products the app had in code, the three of 0028, and the quiz.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r1', NULL, 't') IS NOT NULL;
SELECT jsonb_array_length(api.catalog_view()->'products') = 17;
SELECT (api.catalog_view()->'quiz'->'doc'->>'enabled')::boolean;
SELECT (api.catalog_view()->>'published_version')::int = 5;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'leasing') AS leasing \gset
COMMIT;

-- 2. Rewording a question on a product on offer applies at once and is published.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r2', NULL, 't') IS NOT NULL;
SELECT (api.catalog_save_product('leasing', jsonb_set(:'leasing'::jsonb, '{questions,2,question}', '"Over how many months will you repay?"'), 4, 'clearer wording for the term'))->>'version' = '5';
RESET ROLE;
SELECT (SELECT payload->'doc'->'products' FROM outbox.event WHERE topic = 'catalog.published' ORDER BY created_at DESC LIMIT 1)
       @> '[{"code":"leasing","questions":[{},{},{"question":"Over how many months will you repay?"}]}]';
SELECT (SELECT aggregate_version FROM outbox.event WHERE topic = 'catalog.published' ORDER BY created_at DESC LIMIT 1) = 6;
SET ROLE :api_role;
COMMIT;

-- 2b. The example rate (0025): optional, checked.
RESET ROLE;
SELECT catalog._check_product(:'leasing'::jsonb || '{"exampleRatePct": 7.5}')::text = '';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || '{"exampleRatePct": 75}'), 'example rate must be');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || '{"exampleRatePct": "9"}'), 'example rate must be');
SET ROLE :api_role;

-- 2b-bis. Currencies (0029): optional, known ones, once each, and only next to an amount.
RESET ROLE;
SELECT (SELECT doc->'currencies' FROM catalog.product WHERE code = 'fixed_deposit') = '["MUR","USD","EUR","GBP"]';
SELECT NOT EXISTS (SELECT 1 FROM catalog.product p, jsonb_array_elements(p.doc->'questions') q WHERE q->>'key' = 'currency');
-- Loans (0030): the same ones, for a client paid in them. Cards and overdrafts: rupees.
SELECT count(*) = 7 FROM catalog.product WHERE doc->'currencies' = '["MUR","USD","EUR","GBP"]' AND doc->>'currencyRule' = 'pay';
SELECT NOT EXISTS (SELECT 1 FROM catalog.product WHERE (doc ? 'currencies' OR doc ? 'currencyRule') AND code IN ('credit_card','overdraft'));
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"currencies": ["MUR","USD"]}'), 'only MUR works here') FROM catalog.product WHERE code = 'credit_card';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || '{"currencies": ["USD"]}'), 'keep MUR');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || '{"currencyRule": "maybe"}'), 'pay, pay_or_mur or any');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || jsonb_build_object('currencyNote', repeat('x', 241))), 'up to 240');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"currencyRule": "pay"}'), 'asks what the client is paid in') FROM catalog.product WHERE code = 'fixed_deposit';
SELECT catalog._needs_approval(:'leasing'::jsonb, :'leasing'::jsonb || '{"currencies": ["MUR","USD","EUR","GBP","ZAR"]}');
SELECT catalog._needs_approval(:'leasing'::jsonb, :'leasing'::jsonb - 'currencyRule');
SELECT catalog._needs_approval(:'leasing'::jsonb, :'leasing'::jsonb || '{"currencyRule": "pay_or_mur"}');
SELECT NOT catalog._needs_approval(:'leasing'::jsonb || '{"currencyRule": "any"}', :'leasing'::jsonb);
SELECT NOT catalog._needs_approval(:'leasing'::jsonb, :'leasing'::jsonb || '{"currencies": ["MUR"], "currencyRule": "any"}');
SELECT NOT catalog._needs_approval(:'leasing'::jsonb, :'leasing'::jsonb || '{"currencyNote": "Ask the bank first."}');
SELECT catalog._check_product(:'leasing'::jsonb || '{"currencies": ["MUR"]}')::text = '';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"currencies": []}'), 'at least one currency') FROM catalog.product WHERE code = 'fixed_deposit';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"currencies": ["USD","USD"]}'), 'each once') FROM catalog.product WHERE code = 'fixed_deposit';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"currencies": ["BTC"]}'), 'each once') FROM catalog.product WHERE code = 'fixed_deposit';
SELECT catalog._check_product(doc || '{"currencies": ["USD"]}')::text = '' FROM catalog.product WHERE code = 'offshore_investment';
SET ROLE :api_role;

-- 2c. The info page (0028): every product has one, one on offer can't lose it, and what is wrong with it is said.
RESET ROLE;
SELECT bool_and(doc ? 'info') FROM catalog.product;
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb - 'info'), 'write its info page before offering it');
SELECT catalog._check_product((:'leasing'::jsonb - 'info') || '{"active": false}')::text = '';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', jsonb_set(:'leasing'::jsonb, '{info,rules}', '[]')), 'rules must be 1 to 8 lines');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', jsonb_set(:'leasing'::jsonb, '{info,who}', '["  "]')), 'who must be 1 to 6 lines');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', jsonb_set(:'leasing'::jsonb, '{info,papers,0}', to_jsonb(repeat('x', 121)))), 'papers must be 1 to 10 lines');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb #- '{info,about}'), 'about is required');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb #- '{info,checkedOn}'), 'which day it was checked');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', jsonb_set(:'leasing'::jsonb, '{info,checkedOn}', '"2026-02-30"')), 'is not a day');
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', :'leasing'::jsonb || '{"home": "yes"}'), 'yes or no');

-- 2d. Renovation and Education are personal loans with the same limits; Savings Account waits for a second admin.
SELECT count(*) = 2 FROM catalog.product n, catalog.product p
 WHERE p.code = 'personal_loan' AND n.code IN ('renovation_loan', 'education_loan')
   AND (SELECT bool_and(n.doc->k = p.doc->k) FROM unnest('{productType,active,minAmount,maxAmount,minTerm,maxTerm}'::text[]) k);
SELECT NOT (doc->>'active')::boolean AS off, jsonb_set(doc, '{active}', 'true') AS savings FROM catalog.product WHERE code = 'savings_account' \gset
SELECT :'off'::boolean;
SET ROLE :api_role;
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r2d', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('savings_account', %L, 1, 'offer savings accounts')$$, :'savings'), 'needs a second admin');
COMMIT;

-- 3. Widening the limits of a product on offer takes a second admin.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r3', NULL, 't') IS NOT NULL;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'leasing') AS leasing \gset
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('leasing', %L, 5, 'bigger car loans please')$$,
  jsonb_set(:'leasing'::jsonb, '{maxAmount}', '8000000')), 'needs a second admin');
SELECT (api.catalog_change_request('leasing', jsonb_set(:'leasing'::jsonb, '{maxAmount}', '8000000'), 5, 'bigger car loans please'))->>'id' AS req \gset
SELECT pg_temp.expect_error(format($$SELECT api.catalog_change_approve(%L, 1, NULL)$$, :'req'), 'your own request');
COMMIT;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r4', NULL, 't') IS NOT NULL;
SELECT (api.catalog_change_approve(:'req', 1, 'checked with the bank panel'))->>'status' = 'approved';
SELECT (SELECT (p->'doc'->>'maxAmount')::numeric FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'leasing') = 8000000;
SELECT (api.catalog_view()->>'published_version')::int = 7;
COMMIT;

-- 4. Narrowing applies at once.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r5', NULL, 't') IS NOT NULL;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'leasing') AS leasing \gset
SELECT (api.catalog_save_product('leasing', jsonb_set(:'leasing'::jsonb, '{maxAmount}', '6000000'), 6, 'back to a safer cap'))->>'version' = '7';
COMMIT;

-- 5. A new product: built switched off at once, switched on by a second admin.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r6', NULL, 't') IS NOT NULL;
SELECT jsonb_set(jsonb_set(jsonb_set(jsonb_set(:'leasing'::jsonb, '{code}', '"green-car"'), '{label}', '"Green Car Loan"'),
       '{aliases}', '["electric"]'), '{active}', 'false') AS green \gset
SELECT (api.catalog_save_product('green-car', :'green'::jsonb, 0, 'new electric car product'))->>'version' = '1';
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('green-car', %L, 1, 'switch it on now')$$,
  jsonb_set(:'green'::jsonb, '{active}', 'true')), 'needs a second admin');
SELECT (api.catalog_change_request('green-car', jsonb_set(:'green'::jsonb, '{active}', 'true'), 1, 'ready to offer it'))->>'id' AS req2 \gset
COMMIT;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r7', NULL, 't') IS NOT NULL;
SELECT (api.catalog_change_approve(:'req2', 1, NULL))->>'status' = 'approved';
COMMIT;

-- 6. What is refused.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r8', NULL, 't') IS NOT NULL;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'personal_loan') AS pl \gset
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 2, 'odd limits here')$$,
  jsonb_set(:'pl'::jsonb, '{minAmount}', '3000000')), 'minimum amount is above the maximum');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 2, 'ask purpose twice')$$,
  jsonb_set(:'pl'::jsonb, '{questions}', (:'pl'::jsonb->'questions') || (:'pl'::jsonb->'questions'->2))), 'asked twice');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 4, 'make it a mortgage')$$,
  jsonb_set(:'pl'::jsonb, '{productType}', '"mortgage"')), 'product type cannot change');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 2, 'unknown product type')$$,
  jsonb_set(:'pl'::jsonb, '{productType}', '"crypto"')), 'unknown product type');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 4, 'steal a link word')$$,
  jsonb_set(:'pl'::jsonb, '{aliases}', '["vehicle"]')), 'used by two products');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 4, 'no questions at all')$$,
  jsonb_set(:'pl'::jsonb, '{questions}', '[]')), '1 to 30 questions');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 4, 'select without options')$$,
  jsonb_set(:'pl'::jsonb, '{questions,3,options}', '["only one"]')), 'options must be');
COMMIT;

-- 7. Delete: not while the quiz recommends it; otherwise yes. Reorder: every product once.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r9', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error($$SELECT api.catalog_delete_product('equities', 3, 'shares are going away')$$, 'quiz recommends');
SELECT (api.catalog_delete_product('overdraft', 2, 'not offered any more'))->>'deleted' = 'overdraft';
SELECT jsonb_array_length(api.catalog_view()->'products') = 17;
SELECT pg_temp.expect_error($$SELECT api.catalog_reorder(ARRAY['leasing'], 'only one product listed')$$, 'every product once');
SELECT (SELECT array_agg(p->>'code' ORDER BY p->>'code' DESC) FROM jsonb_array_elements(api.catalog_view()->'products') p) AS rev \gset
SELECT (api.catalog_reorder(:'rev'::text[], 'alphabetical order, reversed'))->'order'->>0 = (:'rev'::text[])[1];
COMMIT;

-- 8. The quiz: checked, and must recommend products that exist.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r10', NULL, 't') IS NOT NULL;
SELECT (api.catalog_view()->'quiz'->'doc') AS quiz \gset
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_quiz(%L, 1, 'recommend a ghost')$$,
  jsonb_set(:'quiz'::jsonb, '{buckets,0,products}', '["ghost"]')), 'products that exist');
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_quiz(%L, 1, 'scores going down')$$,
  jsonb_set(:'quiz'::jsonb, '{buckets,1,upToScore}', '2')), 'scores must go up');
SELECT (api.catalog_save_quiz(jsonb_set(:'quiz'::jsonb, '{buckets,0,products}', '["fixed_deposit","government_bonds","green-car"]'), 1, 'add the green car loan'))->>'version' = '2';
COMMIT;

-- 9. Switching everything off is refused; operations can read, not change.
BEGIN; SELECT api.begin_session('sub-op', 'op@ficium.net', 'r11', NULL, 't') IS NOT NULL;
SELECT jsonb_array_length(api.catalog_view()->'products') = 17;
SELECT NOT (api.catalog_view()->'can'->>'change')::boolean;
SELECT pg_temp.expect_error(format($$SELECT api.catalog_save_product('personal_loan', %L, 2, 'operations edit')$$, :'pl'), 'permission denied');
COMMIT;

-- 10. The backend role has no table access; the audit chain verifies.
SELECT pg_temp.expect_error($$UPDATE catalog.product SET sort = 0$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT * FROM catalog.change_request$$, 'permission denied');
RESET ROLE;
SELECT count(*) = 17 FROM catalog.product;
SELECT (audit.verify_chain(1)).ok;
