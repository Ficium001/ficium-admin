-- Exercises 0038_countries: adding a country with a copy of another's products, keeping catalogues apart, what applies at
-- once and what takes a second admin, what must be there before it opens, and what is sent to the app.
--
-- Run against a SCRATCH app_admin database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -v db=app_admin -f tests/countries.sql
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
\set ke '{"name": "Kenya", "timezone": "Africa/Nairobi", "dial_code": "254", "mobile_lengths": [9], "mobile_starts": ["7", "1"], "mobile_example": "7XX XXXXXX", "id_name": "national ID card", "ordinary_salary": 80000}'
\set kj 'BEGIN; SELECT api.begin_session(''sub-kj'', ''kj@ficium.net'', ''r'', NULL, ''t'') IS NOT NULL;'
\set pj 'BEGIN; SELECT api.begin_session(''sub-pj'', ''pj@ficium.net'', ''r'', NULL, ''t'') IS NOT NULL;'
\set op 'BEGIN; SELECT api.begin_session(''sub-op'', ''op@ficium.net'', ''r'', NULL, ''t'') IS NOT NULL;'

-- 1. Mauritius is there, open and complete, and its catalogue is as it was.
:kj
SELECT jsonb_array_length(api.market_view()->'countries') = 1;
SELECT api.market_view()->'countries'->0 @> '{"country": "MU", "currency": "MUR", "status": "live", "version": 1, "missing": [], "products": 17}';
SELECT api.catalog_view() @> '{"country": "MU", "currency": "MUR", "published_version": 5}';
SELECT jsonb_array_length(api.catalog_view()->'products') = 17;
COMMIT;

-- 2. Adding a country: who may, and what is checked.
:op
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke', 'MU', 'opening in East Africa'), 'permission');
COMMIT;
:kj
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'MU', 'MUR', :'ke', 'MU', 'opening in East Africa'), 'already on the list');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'shilling', :'ke', 'MU', 'opening in East Africa'), 'choose one');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke'::jsonb - 'ordinary_salary', 'MU', 'opening in East Africa'), 'ordinary monthly salary');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke', 'TZ', 'opening in East Africa'), 'products to start from');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke'::jsonb || '{"timezone": "Kenya"}', 'MU', 'opening in East Africa'), 'time zone');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke'::jsonb || '{"mobile_lengths": [2]}', 'MU', 'opening in East Africa'), '4 to 14 digits');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke'::jsonb || '{"mobile_starts": ["+7"]}', 'MU', 'opening in East Africa'), 'first digits');
SELECT pg_temp.expect_error(format('SELECT api.market_add(%L, %L, %L, %L, %L)', 'KE', 'KES', :'ke'::jsonb || '{"vat": 16}', 'MU', 'opening in East Africa'), 'unknown rule vat');
SELECT api.market_add('KE', 'KES', :'ke', 'MU', 'opening in East Africa') IS NOT NULL;
COMMIT;

-- 3. Its products: a copy, all off, in its own money, with no info page and no word of the first country.
:kj
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT api.catalog_view() @> '{"country": "KE", "currency": "KES", "published_version": 0}';
SELECT jsonb_array_length(api.catalog_view()->'products') = 17;
SELECT bool_and(NOT (p->'doc'->>'active')::boolean AND NOT p->'doc' ? 'info' AND NOT p->'doc' ? 'exampleRatePct' AND NOT p->'doc' ? 'maxPaySharePct') FROM jsonb_array_elements(api.catalog_view()->'products') p;
SELECT (api.catalog_view()->'products')::text !~ 'MUR|Mauritius|rupee';
SELECT p->'doc'->'currencies' = '["KES","USD","EUR","GBP"]' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'leasing';
SELECT NOT (api.catalog_view()->'quiz'->'doc'->>'enabled')::boolean;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'personal_loan') AS loan \gset
SELECT api.catalog_in('MU') IS NOT NULL;
SELECT (SELECT p->'doc' FROM jsonb_array_elements(api.catalog_view()->'products') p WHERE p->>'code' = 'personal_loan') AS muloan \gset
SELECT (:'loan'::jsonb->>'maxAmount')::numeric BETWEEN 1.55 * (:'muloan'::jsonb->>'maxAmount')::numeric AND 1.65 * (:'muloan'::jsonb->>'maxAmount')::numeric;
SELECT :'loan'::jsonb || jsonb_build_object('info', :'muloan'::jsonb->'info', 'active', true) AS onloan \gset
SELECT pg_temp.expect_error('SELECT api.catalog_in(''TZ'')', 'unknown country');
COMMIT;
-- The app hears about the country, closed; nothing yet about products.
RESET ROLE;
SELECT payload @> '{"country": "KE", "currency": "KES", "status": "draft", "version": 1, "dial_code": "254", "mobile_lengths": [9], "ordinary_salary": 80000}'
       AND aggregate_id = 'KE' AND aggregate_version = 1 FROM outbox.event WHERE topic = 'market.changed';
SELECT count(*) = 0 FROM outbox.event WHERE topic = 'catalog.published' AND aggregate_id <> 'global';
SET ROLE :api_role;

-- 4. Being set up, its rules change at once. It can't open without a product.
:kj
SELECT api.market_save('KE', :'ke'::jsonb || '{"ordinary_salary": 75000}', 1, 'the statistics office figure') IS NOT NULL;
SELECT pg_temp.expect_error(format('SELECT api.market_save(%L, %L, 1, %L)', 'KE', :'ke', 'an old copy of the page'), 'changed since');
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 2, %L)', 'KE', :'ke', 'live', 'ready for borrowers'), 'Missing: a product on offer');
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 2, %L)', 'KE', :'ke', 'paused', 'not ready for anyone'), 'once it has been open');
SELECT pg_temp.expect_error(format('SELECT api.market_save(%L, %L, 1, %L)', 'MU', :'ke', 'changing an open country'), 'second admin');
COMMIT;

-- 5. A product on offer: checked in the country's money, decided by a second admin, and only there.
:kj
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT pg_temp.expect_error(format('SELECT api.catalog_change_request(%L, %L, 1, %L)', 'personal_loan', :'onloan'::jsonb || '{"currencies": ["MUR","USD"]}', 'offer it in Kenya'), 'KES, USD, EUR');
SELECT api.catalog_change_request('personal_loan', :'onloan', 1, 'offer it in Kenya') IS NOT NULL;
SELECT api.catalog_in('MU') IS NOT NULL;
SELECT jsonb_array_length(api.catalog_view()->'requests') = 0;
SELECT (SELECT c->>'pending' FROM jsonb_array_elements(api.catalog_view()->'countries') c WHERE c->>'country' = 'KE') = '1';
COMMIT;
:pj
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT (api.catalog_view()->'requests'->0->>'id') AS rid \gset
SELECT api.catalog_view()->'requests'->0 @> '{"country": "KE", "currency": "KES"}';
SELECT api.catalog_in('MU') IS NOT NULL;
SELECT pg_temp.expect_error(format('SELECT api.catalog_change_approve(%L, 1, NULL)', :'rid'), 'unknown');   -- another country's
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT api.catalog_change_approve(:'rid', 1, NULL) IS NOT NULL;
COMMIT;
RESET ROLE;
SELECT count(*) = 1 AND bool_and(aggregate_id = 'KE' AND aggregate_version = 1 AND payload @> '{"country": "KE", "version": 1}'
       AND jsonb_array_length(payload->'doc'->'products') = 17) FROM outbox.event WHERE topic = 'catalog.published' AND aggregate_id <> 'global';
SET ROLE :api_role;
:kj
SELECT api.catalog_view() @> '{"published_version": 5}';
SELECT NOT (api.catalog_view()->'history')::text ~ 'offer it in Kenya';
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT api.catalog_view()->'history' @> '[{"resource": "personal_loan"}]';
COMMIT;

-- 6. Opening it: asked by one, approved by another, never by the same.
:kj
SELECT api.market_request('KE', :'ke', 'live', 2, 'ready for borrowers') IS NOT NULL;
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 2, %L)', 'KE', :'ke', 'live', 'asked for it twice'), 'already waiting');
SELECT (api.market_view()->'requests'->0->>'id') AS rid \gset
SELECT pg_temp.expect_error(format('SELECT api.market_decide(%L, 1, %L, NULL)', :'rid', 'approve'), 'four-eyes');
COMMIT;
:op
SELECT pg_temp.expect_error(format('SELECT api.market_decide(%L, 1, %L, NULL)', :'rid', 'approve'), 'permission');
COMMIT;
:pj
SELECT pg_temp.expect_error(format('SELECT api.market_decide(%L, 1, %L, NULL)', :'rid', 'withdraw'), 'permission');
SELECT pg_temp.expect_error(format('SELECT api.market_decide(%L, 1, %L, %L)', :'rid', 'reject', 'no'), 'reason');
SELECT api.market_decide(:'rid', 1, 'approve', NULL) IS NOT NULL;
SELECT (SELECT c FROM jsonb_array_elements(api.market_view()->'countries') c WHERE c->>'country' = 'KE') @> '{"status": "live", "version": 3, "offered": 1, "rules": {"ordinary_salary": 80000}}';
COMMIT;
RESET ROLE;
SELECT payload->>'status' = 'live' AND aggregate_version = 3 FROM outbox.event WHERE topic = 'market.changed' AND aggregate_id = 'KE' ORDER BY aggregate_version DESC LIMIT 1;
SET ROLE :api_role;

-- 7. Open: every change is a request, it can be paused but not go back to being set up, and its last product stays.
:kj
SELECT pg_temp.expect_error(format('SELECT api.market_save(%L, %L, 3, %L)', 'KE', :'ke', 'changing an open country'), 'second admin');
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 3, %L)', 'KE', :'ke', 'draft', 'back to the start'), 'paused once');
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 3, %L)', 'KE', :'ke', 'live', 'no change at all'), 'nothing would change');
SELECT pg_temp.expect_error(format('SELECT api.market_request(%L, %L, %L, 3, %L)', 'KE', :'ke'::jsonb - 'dial_code', 'live', 'without a dial code'), 'Missing: dial code');
SELECT api.catalog_in('KE') IS NOT NULL;
SELECT pg_temp.expect_error(format('SELECT api.catalog_save_product(%L, %L, 2, %L)', 'personal_loan', :'onloan'::jsonb || '{"active": false}', 'stop offering it'), 'at least one product');
SELECT api.market_request('KE', :'ke', 'paused', 3, 'no bank there at the moment') IS NOT NULL;
SELECT (api.market_view()->'requests'->0->>'id') AS rid \gset
SELECT api.market_decide(:'rid', 1, 'withdraw', NULL) IS NOT NULL;
SELECT api.market_view()->'requests'->0->>'status' = 'withdrawn';
COMMIT;

-- 8. A request made before another change is not applied after it.
:kj
SELECT api.market_request('KE', :'ke'::jsonb || '{"ordinary_salary": 90000}', 'live', 3, 'new official statistics') IS NOT NULL;
SELECT (api.market_view()->'requests'->0->>'id') AS rid \gset
COMMIT;
RESET ROLE;
UPDATE market.country SET version = version + 1 WHERE country = 'KE';
SET ROLE :api_role;
:pj
SELECT api.market_decide(:'rid', 1, 'approve', NULL) IS NOT NULL;
SELECT api.market_view()->'requests'->0->>'status' = 'expired';
COMMIT;

-- 9. Limits in a money of large numbers stop at the most a product may have; and the tables are out of the API's reach.
:kj
SELECT api.market_add('ID', 'IDR', '{"name": "Indonesia", "timezone": "Asia/Jakarta", "id_name": "KTP", "ordinary_salary": 50000000}', 'KE', 'trying large numbers') IS NOT NULL;
SELECT api.catalog_in('ID') IS NOT NULL;
SELECT max((p->'doc'->>'maxAmount')::numeric) = 10000000000 FROM jsonb_array_elements(api.catalog_view()->'products') p;
SELECT pg_temp.expect_error('SELECT * FROM market.country', 'permission denied');
SELECT pg_temp.expect_error('SELECT * FROM catalog.product', 'permission denied');
COMMIT;
RESET ROLE;
SET ROLE app_admin_owner;
SELECT count(*) = 17 FROM catalog.product;   -- the owner's own functions see one country at a time
RESET ROLE;
