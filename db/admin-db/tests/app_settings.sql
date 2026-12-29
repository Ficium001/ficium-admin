-- Exercises 0020_app_settings: types and bounds, safer changes apply at once, less-safe changes
-- need a DIFFERENT admin with config.approve, stale and expired requests, locked settings,
-- what reaches the outbox, and what the backend role can reach.
--
-- Run against a SCRATCH app_admin database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -v db=app_admin -f tests/app_settings.sql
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

-- 1. The page shows the curated settings only; the bank-side ones are gone.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r1', NULL, 't') IS NOT NULL;
SELECT jsonb_array_length(api.settings_view()->'settings') = 55;
SELECT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(api.settings_view()->'settings') s WHERE s->>'key' LIKE 'platform.%' OR s->>'key' LIKE 'bid.%');
SELECT (api.settings_view()->'can'->>'approve')::boolean;

-- 2. Types and bounds.
SELECT pg_temp.expect_error($$SELECT api.config_set('security.app_idle_lock_minutes', '0', 1, 'try to turn the lock off')$$, 'between 1 and 60');
SELECT pg_temp.expect_error($$SELECT api.config_set('security.app_idle_lock_minutes', '2.5', 1, 'fractional minutes please')$$, 'whole number');
SELECT pg_temp.expect_error($$SELECT api.config_set('security.password_min_length', '"12"', 1, 'string instead of number')$$, 'whole number');
SELECT pg_temp.expect_error($$SELECT api.config_set('kyc.countries', '[]', 1, 'nobody can do KYC now')$$, 'list of 1 to 300');
SELECT pg_temp.expect_error($$SELECT api.config_set('kyc.countries', '["Mauritius","mauritius"]', 1, 'duplicate names here')$$, 'different names');
SELECT pg_temp.expect_error($$SELECT api.config_set('platform.kyc_required', 'false', 1, 'switch KYC off entirely')$$, 'fixed by policy');

-- 3. Safer applies at once (and reaches the outbox); less safe is refused here.
SELECT (api.config_set('security.app_idle_lock_minutes', '10', 1, 'tighten the app lock for go-live'))->>'version' = '2';
RESET ROLE;
SELECT EXISTS (SELECT 1 FROM outbox.event WHERE topic = 'config.setting_changed' AND aggregate_id = 'security.app_idle_lock_minutes'
               AND (payload->>'value')::int = 10);
SET ROLE :api_role;
SELECT (api.config_set('security.password_min_length', '12', 1, 'longer passwords for everyone'))->>'version' = '2';
SELECT (api.config_set('kyc.countries', '["Mauritius","India","Other"]', 1, 'only markets we serve now'))->>'version' = '2';
SELECT (api.config_set('app.fia_free_messages', '5', 1, 'neutral setting, no approval'))->>'version' = '2';
SELECT pg_temp.expect_error($$SELECT api.config_set('security.app_idle_lock_minutes', '30', 2, 'users complain about the lock')$$, 'needs a second admin');
SELECT (api.config_set('banks.min_left', '2', 1, 'offers without a name are allowed'))->>'version' = '2';
SELECT pg_temp.expect_error($$SELECT api.config_set('banks.min_left', '1', 2, 'one bank is enough again')$$, 'needs a second admin');
SELECT pg_temp.expect_error($$SELECT api.config_set('banks.min_left', '0', 2, 'nobody needs to see it')$$, 'between 1 and 20');
SELECT pg_temp.expect_error($$SELECT api.config_set('banks.choice_on', 'true', 1, 'let clients choose their banks')$$, 'needs a second admin');
COMMIT;

-- 3b. Switching Fixie off has no safe direction: it applies at once.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r1b', NULL, 't') IS NOT NULL;
SELECT (api.config_set('app.fia_enabled', 'false', 1, 'switching Fixie off for a while'))->>'value' = 'false';
ROLLBACK;

-- 4. Four-eyes for loosening: KJ asks, KJ can't approve, OP can't approve, PJ approves.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r2', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error($$SELECT api.config_change_request('security.app_idle_lock_minutes', '5', 2, 'this is tighter not looser')$$, 'does not need approval');
SELECT (api.config_change_request('security.app_idle_lock_minutes', '30', 2, 'users complain about the lock'))->>'id' AS req \gset
SELECT pg_temp.expect_error($$SELECT api.config_change_request('security.app_idle_lock_minutes', '20', 2, 'a second request meanwhile')$$, 'already waiting');
SELECT pg_temp.expect_error(format($$SELECT api.config_change_approve(%L, 1, NULL)$$, :'req'), 'your own request');
COMMIT;
BEGIN; SELECT api.begin_session('sub-op', 'op@ficium.net', 'r3', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error(format($$SELECT api.config_change_approve(%L, 1, NULL)$$, :'req'), 'permission denied');
SELECT pg_temp.expect_error($$SELECT api.config_set('kyc.review_risk_score', '20', 1, 'operations cannot change settings')$$, 'permission denied');
ROLLBACK;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r4', NULL, 't') IS NOT NULL;
SELECT (api.config_change_approve(:'req', 1, 'agreed for UAT'))->>'status' = 'approved';
RESET ROLE;
SELECT (SELECT value FROM config.setting WHERE key = 'security.app_idle_lock_minutes') = '30'::jsonb;
SELECT EXISTS (SELECT 1 FROM audit.event WHERE action = 'config.setting_changed' AND resource_id = 'security.app_idle_lock_minutes'
               AND after->>'requested_by' = 'kj@ficium.net' AND actor_id = :'pj');
SET ROLE :api_role;
COMMIT;

-- 5. A request goes stale if the setting changes before approval.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r5', NULL, 't') IS NOT NULL;
SELECT (api.config_change_request('kyc.review_risk_score', '40', 1, 'fewer manual reviews please'))->>'id' AS req2 \gset
SELECT (api.config_set('kyc.review_risk_score', '25', 1, 'meanwhile tighten it'))->>'version' = '2';
COMMIT;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r6', NULL, 't') IS NOT NULL;
SELECT (api.config_change_approve(:'req2', 1, NULL))->>'status' = 'expired';
RESET ROLE;
SELECT (SELECT value FROM config.setting WHERE key = 'kyc.review_risk_score') = '25'::jsonb;
SET ROLE :api_role;
COMMIT;

-- 6. Withdraw and reject.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r7', NULL, 't') IS NOT NULL;
SELECT (api.config_change_request('kyc.scan_limit_anon_per_hour', '50', 1, 'busy launch weekend'))->>'id' AS req3 \gset
COMMIT;
BEGIN; SELECT api.begin_session('sub-pj', 'pj@ficium.net', 'r8', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error(format($$SELECT api.config_change_withdraw(%L, 1)$$, :'req3'), 'permission denied: config.change');
SELECT (api.config_change_reject(:'req3', 1, 'too high for a pre-auth endpoint'))->>'status' = 'rejected';
COMMIT;

-- 6b. A fixed list of choices; retention never under 7, and lowering it needs approval.
BEGIN; SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r9', NULL, 't') IS NOT NULL;
SELECT pg_temp.expect_error($$SELECT api.config_set('app.fia_model', '"gpt-5"', 1, 'try another model')$$, 'one of the listed options');
SELECT (api.config_set('app.fia_model', '"claude-haiku-5-5"', 1, 'cheaper model for UAT'))->>'version' = '2';
SELECT pg_temp.expect_error($$SELECT api.config_set('compliance.account_closure_retention_years', '6', 1, 'shorter retention')$$, 'between 7 and 50');
SELECT (api.config_set('compliance.account_closure_retention_years', '10', 1, 'keep records longer'))->>'version' = '2';
SELECT pg_temp.expect_error($$SELECT api.config_set('compliance.account_closure_retention_years', '8', 2, 'back down a bit')$$, 'needs a second admin');
SELECT pg_temp.expect_error($$SELECT api.config_set('kyc.upload_max_mb', '10', 1, 'bigger scans please')$$, 'needs a second admin');
SELECT (api.config_set('kyc.upload_max_mb', '4', 1, 'smaller uploads'))->>'version' = '2';
COMMIT;

-- 7. The backend role has no table access.
SELECT pg_temp.expect_error($$UPDATE config.setting SET value = '60' WHERE key = 'security.app_idle_lock_minutes'$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT * FROM config.change_request$$, 'permission denied');
RESET ROLE;

-- 8. The audit chain still verifies.
SELECT (audit.verify_chain(1)).ok;
