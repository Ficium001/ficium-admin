-- Exercises portal_admin 0015 (required documents and staff uploads) end to end:
-- who may upload a bank's document, what is recorded, and doc_type.set as a
-- four-eyes change (never your own request).
--
-- Run against a SCRATCH database only (it creates admins). From db/admin-db:
--   OPERATOR_URL=postgres://<operator>@localhost/postgres ./migrate.sh cluster
--   OPERATOR_URL=postgres://<operator>@localhost/postgres ./migrate.sh portal_admin
--   psql postgres://<operator>@localhost/portal_admin -X -q -t -f tests/compliance_documents.sql
-- Every line of output is "t" or "ok   refused: ..."; any error stops the run.
\set ON_ERROR_STOP 1
\set QUIET 1
SET ROLE portal_admin_owner;
SELECT iam.bootstrap_super_admin('kj@ficium.net', 'KJ') AS kj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('comp@ficium.net', 'Compliance') RETURNING id AS comp \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'comp', 'compliance');
INSERT INTO iam.admin_user (email, display_name) VALUES ('ops@ficium.net', 'Operations') RETURNING id AS ops \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'ops', 'operations');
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

\set bank '11111111-1111-4111-8111-111111111111'
\set dtype '22222222-2222-4222-8222-222222222222'

-- 1. compliance uploads a bank's document: the command names the uploader as maker
BEGIN;
SELECT api.begin_session('ficium-auth:aaaaaaaa-0000-4000-8000-00000000000c', 'comp@ficium.net', 'r1', '10.0.0.2', 'test') \gset s_
SELECT api.document_upload_prepare(:'bank', :'dtype', :'bank' || '/staff/' || :'dtype' || '/33333333-3333-4333-8333-333333333333.pdf',
  'Board resolution.pdf', 'application/pdf', '2027-12-31') AS cmd \gset
SELECT (:'cmd'::jsonb->>'op') = 'document.register' AS "register command",
       (:'cmd'::jsonb->>'maker_sub') = 'aaaaaaaa-0000-4000-8000-00000000000c' AS "uploader is the maker",
       (:'cmd'::jsonb->'args'->>'expiry_date') = '2027-12-31' AS "expiry passed on";
SELECT :'cmd'::jsonb->>'command_id' AS cid \gset
SELECT api.document_upload_record_result(:'cid', '{"data": {"id": "44444444-4444-4444-8444-444444444444", "status": "pending"}}');
SELECT (SELECT result->'data'->>'status' FROM compliance.document_upload WHERE command_id = :'cid') = 'pending' AS "result recorded";
SELECT pg_temp.expect_error(format($$SELECT api.document_upload_record_result(%L, '{}')$$, :'cid'), 'nothing to record');
SELECT pg_temp.expect_error(format($$SELECT api.document_upload_prepare(%L, %L, 'x/staff/y/z.exe', 'virus.exe', 'application/x-msdownload')$$, :'bank', :'dtype'), 'check');
COMMIT;

-- 2. operations cannot upload (no compliance.review)
BEGIN;
SELECT api.begin_session('ficium-auth:aaaaaaaa-0000-4000-8000-00000000000d', 'ops@ficium.net', 'r2', '10.0.0.3', 'test') \gset s_
SELECT pg_temp.expect_error(format($$SELECT api.document_upload_prepare(%L, %L, 'abcdefghijk', 'a.pdf', 'application/pdf')$$, :'bank', :'dtype'), 'permission');
COMMIT;

-- 3. doc_type.set is four-eyes: compliance asks, never approves its own, KJ approves
BEGIN;
SELECT api.begin_session('ficium-auth:aaaaaaaa-0000-4000-8000-00000000000c', 'comp@ficium.net', 'r3', '10.0.0.2', 'test') \gset s_
SELECT api.change_request_create('doc_type.set', 'board_resolution', 'Board resolution',
  '{"code": "board_resolution", "label": "Board resolution", "is_mandatory": true, "applies_to": ["commercial_bank"]}',
  'Required by the BoM onboarding circular for every commercial bank',
  '{"exists": false}', '{"rows": [{"field": "Document", "before": null, "after": "Board resolution"}], "described": true}') AS cr \gset
SELECT (:'cr'::jsonb->>'status') = 'pending' AS "request waiting";
SELECT :'cr'::jsonb->>'id' AS crid \gset
SELECT pg_temp.expect_error(format($$SELECT api.change_request_approve(%L, 1, 'self')$$, :'crid'), 'own');
COMMIT;
BEGIN;
SELECT api.begin_session('ficium-auth:aaaaaaaa-0000-4000-8000-0000000000aa', 'kj@ficium.net', 'r4', '10.0.0.1', 'test') \gset s_
SELECT api.change_request_approve(:'crid', 1, 'agreed') AS ap \gset
SELECT (:'ap'::jsonb->'command'->>'op') = 'doc_type.set' AS "approval yields the command",
       (:'ap'::jsonb->'command'->'args'->>'code') = 'board_resolution' AS "with the args asked for";
COMMIT;

-- 4. the backend role has no table access, only the functions
SET ROLE portal_admin_api;
SELECT pg_temp.expect_error($$SELECT count(*) FROM compliance.document_upload$$, 'permission denied');
RESET ROLE;

-- 5. every step is in the audit chain
SELECT count(*) >= 3 AS "audited" FROM audit.event
 WHERE action IN ('document.uploaded', 'doc_type.set.requested', 'doc_type.set.approved');
