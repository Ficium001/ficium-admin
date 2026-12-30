-- Exercises 0033_faqs: drafts, asking, a second admin approves, what clients keep reading meanwhile, hiding, order, who may do what.
--
-- Run against a SCRATCH app_admin database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -v db=app_admin -f tests/faqs.sql
-- Every line of output is "t" or "ok   refused: ..."; any error stops the run.
\set ON_ERROR_STOP 1
\set QUIET 1
SELECT :'db' || '_owner' AS owner_role, :'db' || '_api' AS api_role \gset
SET ROLE :owner_role;
SELECT iam.bootstrap_super_admin('kj@ficium.net', 'KJ') AS kj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('pj@ficium.net', 'PJ') RETURNING id AS pj \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'pj', 'super_admin');
INSERT INTO iam.admin_user (email, display_name) VALUES ('ro@ficium.net', 'RO') RETURNING id AS ro \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'ro', 'read_only');
RESET ROLE;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'EXPECTED FAILURE but succeeded: %', p_sql;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'EXPECTED FAILURE%' THEN RAISE; END IF;
  IF SQLERRM NOT ILIKE '%' || p_like || '%' THEN RAISE EXCEPTION 'wrong error for %: %', p_sql, SQLERRM; END IF;
  RETURN 'ok   refused: ' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.yes(b boolean) RETURNS text LANGUAGE plpgsql AS $$ BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'not true'; END IF; RETURN 't'; END $$;
-- The first question, as the page has it. And the list last sent to the app.
CREATE FUNCTION pg_temp.f(k text) RETURNS text LANGUAGE sql AS $$ SELECT x->>k FROM jsonb_array_elements(api.faq_view()->'faqs') x WHERE x->>'question' LIKE 'What is Ficium%' $$;
CREATE FUNCTION pg_temp.sent() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT payload FROM outbox.event WHERE topic = 'faq.published' ORDER BY aggregate_version DESC LIMIT 1 $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;
SET ROLE :api_role;

BEGIN; SELECT pg_temp.yes(api.begin_session('sub-kj', 'kj@ficium.net', 'r1', NULL, 't') IS NOT NULL);
SELECT pg_temp.yes(jsonb_array_length(api.faq_view()->'faqs') = 15 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(api.faq_view()->'faqs') x WHERE x->'shown' <> 'null'));
SELECT pg_temp.yes(api.faq_ask(ARRAY(SELECT (x->>'id')::uuid FROM jsonb_array_elements(api.faq_view()->'faqs') x)) = 15);
SELECT pg_temp.yes(pg_temp.sent() IS NULL);
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, %s, ''approve'', NULL)', pg_temp.f('id'), pg_temp.f('version')), 'four-eyes');
SELECT pg_temp.expect_error(format('SELECT api.faq_ask(ARRAY[%L]::uuid[])', pg_temp.f('id')), 'nothing to ask');
COMMIT;

BEGIN; SELECT pg_temp.yes(api.begin_session('sub-ro', 'ro@ficium.net', 'r2', NULL, 't') IS NOT NULL);
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, %s, ''approve'', NULL)', pg_temp.f('id'), pg_temp.f('version')), 'faq.approve');
SELECT pg_temp.expect_error('SELECT api.faq_save(NULL, 0, ''MU'', ''T'', ''A question?'', ''An answer here'')', 'faq.change');
COMMIT;

-- The second admin approves two. Those two reach the app, in order.
BEGIN; SELECT pg_temp.yes(api.begin_session('sub-pj', 'pj@ficium.net', 'r3', NULL, 't') IS NOT NULL);
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, 1, ''approve'', NULL)', pg_temp.f('id')), 'changed since');
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, %s, ''withdraw'', NULL)', pg_temp.f('id'), pg_temp.f('version')), 'only the person who asked');
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, %s, ''reject'', ''no'')', pg_temp.f('id'), pg_temp.f('version')), 'reason of 10');
SELECT pg_temp.yes(api.faq_decide((x->>'id')::uuid, (x->>'version')::bigint, 'approve', NULL)::text = '') FROM jsonb_array_elements(api.faq_view()->'faqs') WITH ORDINALITY t(x, n) WHERE n <= 2;
SELECT pg_temp.yes(pg_temp.sent()->>'version' = '2' AND pg_temp.sent()->>'country' = 'MU' AND jsonb_array_length(pg_temp.sent()->'items') = 2 AND pg_temp.sent()->'items'->0->>'question' = 'What is Ficium?');
-- PJ rewrites one. Clients keep the approved text, and PJ can't approve PJ's own words, whoever asks.
SELECT pg_temp.yes(api.faq_save(pg_temp.f('id')::uuid, pg_temp.f('version')::bigint, 'MU', 'How Ficium works', 'What is Ficium, in short?', 'A marketplace for money.') IS NOT NULL);
SELECT pg_temp.yes(pg_temp.f('shown')::jsonb->>'question' = 'What is Ficium?' AND pg_temp.sent()->>'version' = '2');
COMMIT;
BEGIN; SELECT pg_temp.yes(api.begin_session('sub-kj', 'kj@ficium.net', 'r4', NULL, 't') IS NOT NULL);
SELECT pg_temp.yes(api.faq_ask(ARRAY[pg_temp.f('id')::uuid]) = 1); COMMIT;
BEGIN; SELECT pg_temp.yes(api.begin_session('sub-pj', 'pj@ficium.net', 'r5', NULL, 't') IS NOT NULL);
SELECT pg_temp.expect_error(format('SELECT api.faq_decide(%L, %s, ''approve'', NULL)', pg_temp.f('id'), pg_temp.f('version')), 'four-eyes');
COMMIT;

-- Hiding is immediate, needs a reason; deleting needs hiding first; the order takes every question once.
BEGIN; SELECT pg_temp.yes(api.begin_session('sub-kj', 'kj@ficium.net', 'r6', NULL, 't') IS NOT NULL);
SELECT pg_temp.expect_error(format('SELECT api.faq_delete(%L, %s)', pg_temp.f('id'), pg_temp.f('version')), 'hide it first');
SELECT pg_temp.expect_error(format('SELECT api.faq_hide(%L, %s, ''x'')', pg_temp.f('id'), pg_temp.f('version')), 'reason of 10');
SELECT pg_temp.yes(api.faq_hide(pg_temp.f('id')::uuid, pg_temp.f('version')::bigint, 'the wording is wrong')::text = '');
SELECT pg_temp.yes(jsonb_array_length(pg_temp.sent()->'items') = 1 AND pg_temp.f('shown') IS NULL);
SELECT pg_temp.yes(api.faq_delete(pg_temp.f('id')::uuid, pg_temp.f('version')::bigint)::text = '');
SELECT pg_temp.expect_error('SELECT api.faq_order(''MU'', ARRAY[gen_random_uuid()])', 'the list changed');
SELECT pg_temp.yes(api.faq_order('MU', ARRAY(SELECT (x->>'id')::uuid FROM jsonb_array_elements(api.faq_view()->'faqs') WITH ORDINALITY t(x, n) ORDER BY n DESC))::text = '');
SELECT pg_temp.yes(api.faq_view()->'faqs'->0->>'question' = 'What does risk mean when I invest?');
SELECT pg_temp.expect_error('SELECT api.faq_save(NULL, 0, ''Mauritius'', ''T'', ''A question?'', ''An answer here'')', 'check constraint');
SELECT pg_temp.expect_error('SELECT * FROM content.faq', 'permission denied');
SELECT pg_temp.yes(jsonb_array_length(api.faq_view()->'history') >= 20);
COMMIT;
