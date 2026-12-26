-- Exercises app_admin 0027_help_and_documents.sql: taking a request from the app, what the client is told, unlocking and
-- correcting a document with two people, expiry, permissions, what is sent to the app, audit chain and role reach.
--
-- Run against a SCRATCH database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -f tests/help_and_documents.sql
-- Every line of output is "t" or "ok   refused: ..."; any error stops the run.
\set ON_ERROR_STOP 1
\set QUIET 1
SET ROLE app_admin_owner;
SELECT iam.bootstrap_super_admin('kj@ficium.net', 'KJ') AS kj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('co@ficium.net', 'CO') RETURNING id AS co \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'co', 'compliance');
INSERT INTO iam.admin_user (email, display_name) VALUES ('op@ficium.net', 'OP') RETURNING id AS op \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'op', 'operations');
INSERT INTO iam.admin_user (email, display_name) VALUES ('ro@ficium.net', 'RO') RETURNING id AS ro \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'ro', 'read_only');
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
CREATE OR REPLACE FUNCTION pg_temp.must(p_ok boolean, p_what text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF; RETURN true; END $$;
/** What the app would receive: the newest event for one aggregate. */
CREATE OR REPLACE FUNCTION pg_temp.sent(p_topic text, p_id uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT payload || jsonb_build_object('_v', aggregate_version) FROM outbox.event WHERE topic = p_topic AND aggregate_id = p_id::text ORDER BY aggregate_version DESC LIMIT 1 $$;

\set client '00000000-0000-4000-8000-0000000000c1'
\set wrong '00000000-0000-4000-8000-0000000000d1'
\set other '00000000-0000-4000-8000-0000000000d2'
\set ask '00000000-0000-4000-8000-0000000000a1'
\set phone '00000000-0000-4000-8000-0000000000a2'
SELECT jsonb_build_object('id', :'ask', 'ref', 'H-00001', 'kind', 'document', 'status', 'sent', 'created_at', clock_timestamp() - interval '2 days',
  'client_id', :'client', 'name', 'Priya Sample', 'contact', 'priya@example.com', 'document', jsonb_build_object('id', :'wrong', 'file_name', 'october.pdf'),
  'messages', '[{"from_client":true,"body":"I sent October, the bank asked for November"}]'::jsonb) AS request \gset

-- 1. operations takes the request: an ordinary case, on the client's clock, and the client is told
BEGIN;
SELECT api.begin_session('sub-op', 'op@ficium.net', 'r1', '10.0.0.2', 'test') \gset s_
SELECT api.case_take_from_app(:'request') AS c \gset
SELECT :'c'::jsonb->>'id' AS id \gset
SELECT pg_temp.must(:'c'::jsonb->>'subject' = 'Wrong document sent: october.pdf' AND :'c'::jsonb->>'kind' = 'problem' AND :'c'::jsonb->>'category' = 'document'
  AND (:'c'::jsonb->>'days_left')::int = 3 AND :'c'::jsonb->>'owner' = 'op@ficium.net' AND :'c'::jsonb->>'acknowledged_at' IS NOT NULL, 'the case');
SELECT pg_temp.expect_error(format('SELECT api.case_take_from_app(%L)', :'request'), 'already took this one');
SELECT pg_temp.expect_error($$SELECT api.case_take_from_app('{"id":"00000000-0000-4000-8000-0000000000a9","kind":"rant"}')$$, 'could not be read');
SELECT pg_temp.expect_error(format('SELECT api.case_take_from_app(%L)', :'request'::jsonb || '{"id":"00000000-0000-4000-8000-0000000000a8","status":"withdrawn"}'), 'withdrawn');
-- a note stays inside; a question reaches the client
SELECT (api.case_act(:'id', 1, 'note', 'Looks like a genuine mistake to me', null, null, null)->>'version')::int = 2 AS "a note";
SELECT (api.case_reply(:'id', 2, 'Which month did the bank ask for?', true)->>'version')::int = 3 AS "a question";
SELECT pg_temp.expect_error(format($$SELECT api.case_reply(%L, 2, 'Again', false)$$, :'id'), 'changed since');
-- operations may ask, never decide
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'october.pdf', 'unlock', 31, null, null, 'The client sent the wrong month')$$, :'id', :'client', :'wrong'), '1 to 30 days');
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'october.pdf', 'correct', null, null, null, 'The client sent the wrong month')$$, :'id', :'client', :'wrong'), 'right type or date');
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'id.jpg', 'correct', null, 'passport', null, 'The client sent the wrong month')$$, :'id', :'client', :'wrong'), 'right type or date');
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'october.pdf', 'unlock', 7, null, null, 'The client sent the wrong month')$$, :'id', :'phone', :'wrong'), 'another client');
SELECT pg_temp.must(x->>'status' = 'pending' AND x->>'maker' = 'op@ficium.net', 'operations only asks') AS good, x->>'id' AS dr
  FROM (SELECT api.case_document_request(:'id', :'client', :'wrong', 'october.pdf', 'unlock', 7, null, null, 'The client sent the wrong month') AS x) t \gset
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'october.pdf', 'unlock', 7, null, null, 'The client sent the wrong month')$$, :'id', :'client', :'wrong'), 'already waiting');
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 1, 'approve', null)$$, :'dr'), 'document.approve');
SELECT api.case_document_decide(:'dr', 1, 'withdraw', null)->>'status' = 'withdrawn' AS "and may withdraw it";
COMMIT;
SELECT pg_temp.must(e->>'status' = 'needs_you' AND jsonb_array_length(e->'replies') = 2 AND (e->>'_v')::int = 2 AND e->'replies'->1->>'text' = 'Which month did the bank ask for?'
  AND e::text NOT LIKE '%genuine mistake%', 'the client reads the question, never the note') FROM (SELECT pg_temp.sent('help.request_updated', :'ask') AS e) t;
SELECT pg_temp.must(pg_temp.sent('document.lock_changed', :'wrong') IS NULL, 'nothing was unlocked');

-- 2. the client asked, so one approver is the second person. Once: the next needs another admin
BEGIN;
SELECT api.begin_session('sub-co', 'co@ficium.net', 'r2', '10.0.0.3', 'test') \gset s_
SELECT x->>'status' = 'approved' AND x->>'maker' = 'the client' AND x->>'checker' = 'co@ficium.net' AS "client and compliance"
  FROM (SELECT api.case_document_request(:'id', :'client', :'wrong', 'october.pdf', 'unlock', 7, null, null, 'The client sent the wrong month') AS x) t;
SELECT pg_temp.must(x->>'status' = 'pending', 'a second one waits') AS good, x->>'id' AS dr2, x->>'version' AS v2
  FROM (SELECT api.case_document_request(:'id', :'client', :'wrong', 'october.pdf', 'correct', null, null, DATE '2026-10-31', 'It was filed under the wrong date') AS x) t \gset
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 1, 'approve', null)$$, :'dr2'), 'four-eyes');
-- a document the client did not ask about is staff's own idea
SELECT pg_temp.must(x->>'status' = 'pending', 'another document waits') AS good, x->>'id' AS dr3
  FROM (SELECT api.case_document_request(:'id', :'client', :'other', 'statement.pdf', 'unlock', 3, null, null, 'They mentioned this one on the phone') AS x) t \gset
COMMIT;
SELECT pg_temp.must((e->>'_v')::int = 1 AND (e->>'unlocked_until')::timestamptz BETWEEN now() + interval '6 days 23 hours' AND now() + interval '7 days 1 minute'
  AND e->>'asked_by' = 'the client' AND e->>'approved_by' = 'co@ficium.net' AND e->>'client_id' = :'client', 'what the app gets') FROM (SELECT pg_temp.sent('document.lock_changed', :'wrong') AS e) t;

BEGIN;
SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r3', '10.0.0.1', 'test') \gset s_
SELECT jsonb_array_length(api.case_page()->'waiting_documents') = 2 AND (api.case_page()->>'can_approve_document')::boolean AS "two wait";
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 9, 'approve', null)$$, :'dr2'), 'changed since');
SELECT api.case_document_decide(:'dr2', 1, 'approve', 'Checked with the client')->>'status' = 'approved' AS "approved by another";
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 1, 'reject', 'no')$$, :'dr3'), 'reason');
SELECT api.case_document_decide(:'dr3', 1, 'reject', 'Nothing is wrong with this one')->>'status' = 'rejected' AS "refused with a reason";
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 2, 'approve', null)$$, :'dr3'), 'changed since');
COMMIT;
SELECT pg_temp.must((e->>'_v')::int = 2 AND e->>'doc_date' = '2026-10-31' AND (e->>'unlocked_until')::timestamptz > now(), 'the last message holds both decisions') FROM (SELECT pg_temp.sent('document.lock_changed', :'wrong') AS e) t;

-- 3. answering and reopening tell the client; a phone case never does, and its document needs two admins
BEGIN;
SELECT api.begin_session('sub-kj', 'kj@ficium.net', 'r4', '10.0.0.1', 'test') \gset s_
SELECT (SELECT c->>'version' FROM jsonb_array_elements(api.case_page()->'open') c WHERE c->>'id' = :'id') AS v \gset
SELECT api.case_act(:'id', :v, 'resolve', 'We opened your document. Please send November.', null, null, null)->>'status' = 'resolved' AS "answered";
SELECT pg_temp.expect_error(format($$SELECT api.case_reply(%L, %s + 1, 'One more thing', false)$$, :'id', :'v'), 'reopen it');
SELECT pg_temp.expect_error(format($$SELECT api.case_document_request(%L, %L, %L, 'october.pdf', 'unlock', 7, null, null, 'The client sent the wrong month')$$, :'id', :'client', :'wrong'), 'reopen it first');
SELECT api.case_open('problem', 'document', 'Wrong statement sent', 'Called to say the statement was the wrong one', 'Priya Sample', '+230 5000 0000', :'client', 'phone', now())->>'id' AS p \gset
SELECT pg_temp.expect_error(format($$SELECT api.case_reply(%L, 1, 'Hello there', false)$$, :'p'), 'did not come from the app');
SELECT api.case_documents_open(:'p') = :'client' AS "whose documents";
SELECT pg_temp.must(x->>'status' = 'pending', 'staff raised it: a second admin') AS good, x->>'id' AS dr4
  FROM (SELECT api.case_document_request(:'p', :'client', :'other', 'statement.pdf', 'unlock', 3, null, null, 'The client called about this one') AS x) t \gset
COMMIT;
SELECT pg_temp.must(e->>'status' = 'answered' AND e->'replies'->2->>'text' = 'We opened your document. Please send November.', 'the answer') FROM (SELECT pg_temp.sent('help.request_updated', :'ask') AS e) t;
SET ROLE app_admin_owner;
UPDATE support.document_request SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = :'dr4';
RESET ROLE;
BEGIN;
SELECT api.begin_session('sub-co', 'co@ficium.net', 'r5', '10.0.0.3', 'test') \gset s_
SELECT pg_temp.expect_error(format($$SELECT api.case_document_decide(%L, 1, 'approve', null)$$, :'dr4'), 'expired');
SELECT x->>'status' = 'pending' AS "asked again after it expired" FROM (SELECT api.case_document_request(:'p', :'client', :'other', 'statement.pdf', 'unlock', 3, null, null, 'The client called about this one') AS x) t;
SELECT (api.case_act(:'id', :v + 1, 'reopen', 'The client says it still does not work', null, null, null)->>'reopened')::int = 1 AS "reopened";
COMMIT;
SELECT pg_temp.must(e->>'status' = 'in_review' AND e::text NOT LIKE '%still does not work%', 'reopened, without our reason') FROM (SELECT pg_temp.sent('help.request_updated', :'ask') AS e) t;

-- 4. read-only sees nothing; audit; role reach
BEGIN;
SELECT api.begin_session('sub-ro', 'ro@ficium.net', 'r6', '10.0.0.4', 'test') \gset s_
SELECT pg_temp.expect_error('SELECT api.case_page()', 'permission');
SELECT pg_temp.expect_error(format('SELECT api.case_documents_open(%L)', :'p'), 'permission');
COMMIT;
SET ROLE app_admin_owner;
SELECT count(*) = 4 AS "every message to the client audited" FROM audit.event WHERE action = 'case.client_told';
SELECT (audit.verify_chain()).ok AS "audit chain verifies";
RESET ROLE;
SET ROLE app_admin_api;
SELECT pg_temp.expect_error('SELECT * FROM support.reply', 'permission denied');
SELECT pg_temp.expect_error(format($$SELECT support._document_approve(%L, %L, null)$$, :'dr4', :'kj'), 'permission denied');
RESET ROLE;
SET ROLE app_admin_readonly;
SELECT count(*) = 6 AS "reporting sees how many" FROM (SELECT action, status FROM support.document_request) t;
SELECT pg_temp.expect_error('SELECT reason FROM support.document_request', 'permission denied');
RESET ROLE;
