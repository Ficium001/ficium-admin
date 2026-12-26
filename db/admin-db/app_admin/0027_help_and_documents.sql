-- 0027_help_and_documents.sql — what a client asks us in the app, and putting right a document sent by mistake.
-- Needs app migration 20261230090000_document_lock_and_help first: it receives what is decided here.
--
-- A request from the app becomes an ordinary case (0016) when somebody takes it: same owner, deadlines (counted from when
-- the client wrote, not from when we looked) and register. Two things are new for those cases:
--   * What the client reads is kept apart (support.reply) from what staff write for each other (support.event). Taking a
--     request, replying, answering and reopening tell the client; a note never does.
--   * Every message to the app carries all replies so far, so one that is late or lost is made up for by the next.
--
-- A document is locked once a bank has it. Two decisions can be taken about one:
--   unlock   the client may send another in its place, for some days. Then it locks again by itself.
--   correct  its type or date was recorded wrong. The file is not touched.
-- Two people, always: when the client asked in the app about that very document, they are one and the admin is the other.
-- Anything staff raise themselves (a phone call, another document) waits for a second admin. Nobody at Ficium can replace a
-- client's file, and a document from the ID check is never unlocked: a wrong one means a new ID check.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO iam.permission (code, description) VALUES
  ('document.request', 'Ask to unlock or correct a document a client sent to a bank'),
  ('document.approve', 'Decide whether a client''s document is unlocked or corrected');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('super_admin', 'document.request'), ('compliance', 'document.request'), ('operations', 'document.request'),
  ('super_admin', 'document.approve'), ('compliance', 'document.approve');

ALTER TABLE support.case_item
  DROP CONSTRAINT case_item_category_check,
  ADD CONSTRAINT case_item_category_check CHECK (category IN ('kyc','request','bids','deal','document','account','app','fees','privacy','conduct','other')),
  ADD COLUMN app_request_id uuid UNIQUE,
  ADD COLUMN app_ref        text,
  ADD COLUMN document_id    uuid,
  ADD COLUMN document_name  text CHECK (length(document_name) <= 300),
  ADD CHECK (app_request_id IS NULL OR (client_id IS NOT NULL AND channel = 'app' AND app_ref IS NOT NULL)),
  ADD CHECK (document_id IS NULL OR app_request_id IS NOT NULL);
COMMENT ON COLUMN support.case_item.document_id IS 'The document the client asked about in the app. Set from the app''s own answer, never typed.';

ALTER TABLE support.event DROP CONSTRAINT event_kind_check,
  ADD CONSTRAINT event_kind_check CHECK (kind IN ('opened','note','acknowledged','assigned','resolved','withdrawn','reopened','referred','replied','document'));

CREATE TABLE support.reply (
  case_id   uuid NOT NULL REFERENCES support.case_item(id),
  n         int NOT NULL,
  status    text NOT NULL CHECK (status IN ('in_review','needs_you','answered')),
  text      text NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id  uuid NOT NULL REFERENCES iam.admin_user(id),
  PRIMARY KEY (case_id, n)
);
COMMENT ON TABLE support.reply IS 'What the client was told in the app, word for word.';

CREATE FUNCTION support._tell(p_case uuid, p_actor uuid, p_status text, p_text text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE c support.case_item; v int; ev uuid;
BEGIN
  SELECT * INTO c FROM support.case_item WHERE id = p_case FOR UPDATE;
  SELECT coalesce(max(n), 0) + 1 INTO v FROM support.reply WHERE case_id = c.id;
  IF v > 200 THEN RAISE EXCEPTION 'too many replies on one case: open a new one' USING ERRCODE = '22023'; END IF;
  INSERT INTO support.reply (case_id, n, status, text, actor_id) VALUES (c.id, v, p_status, p_text, p_actor);
  ev := audit.record('case.client_told', 'support_case', c.ref, NULL, NULL, jsonb_build_object('app_ref', c.app_ref, 'reply', v, 'status', p_status, 'text', p_text));
  PERFORM outbox.enqueue('help.request_updated', 'help_request', c.app_request_id::text, v, jsonb_build_object(
    'request_id', c.app_request_id, 'version', v, 'status', p_status,
    'replies', (SELECT jsonb_agg(jsonb_build_object('n', r.n, 'at', r.at, 'text', r.text) ORDER BY r.n) FROM support.reply r WHERE r.case_id = c.id)), ev);
END $$;

-- The answer, and a reopening, reach the client whichever way they are recorded (api.case_act, 0016).
CREATE FUNCTION support._tell_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE c support.case_item;
BEGIN
  SELECT * INTO c FROM support.case_item WHERE id = NEW.case_id;
  IF c.app_request_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.kind = 'resolved' THEN
    PERFORM support._tell(c.id, NEW.actor_id, 'answered', left(c.outcome || coalesce(E'\n\nWhat we put right: ' || c.redress, ''), 4000));
  ELSE
    PERFORM support._tell(c.id, NEW.actor_id, 'in_review', 'We have opened your request again. We will write to you here.');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tell_outcome AFTER INSERT ON support.event FOR EACH ROW WHEN (NEW.kind IN ('resolved', 'reopened')) EXECUTE FUNCTION support._tell_outcome();

-- ── Documents ───────────────────────────────────────────────────────────────
CREATE TABLE support.document_request (
  id              uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  case_id         uuid NOT NULL REFERENCES support.case_item(id),
  client_id       uuid NOT NULL,
  document_id     uuid NOT NULL,
  document_name   text NOT NULL CHECK (length(document_name) BETWEEN 1 AND 300),
  action          text NOT NULL CHECK (action IN ('unlock', 'correct')),
  days            int CHECK (days BETWEEN 1 AND 30),
  doc_type        text CHECK (doc_type IN ('title_deed','valuation_report','land_registry_extract','payslip','employment_letter','tax_return',
                    'bank_statement','loan_statement','credit_card_statement','brn_certificate','audited_accounts','insurance_policy','other')),
  doc_date        date CHECK (doc_date BETWEEN DATE '1990-01-01' AND DATE '2100-01-01'),
  reason          text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn','expired')),
  maker_id        uuid REFERENCES iam.admin_user(id),   -- null: the client asked, in the app
  checker_id      uuid REFERENCES iam.admin_user(id),
  decision_note   text CHECK (length(decision_note) <= 2000),
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at      timestamptz NOT NULL DEFAULT clock_timestamp() + interval '72 hours',
  decided_at      timestamptz,
  unlocked_until  timestamptz,
  version         bigint NOT NULL DEFAULT 1,
  CHECK (checker_id IS NULL OR maker_id IS NULL OR checker_id <> maker_id),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved','rejected') OR checker_id IS NOT NULL),
  CHECK (maker_id IS NOT NULL OR status = 'approved'),
  CHECK (CASE action WHEN 'unlock' THEN days IS NOT NULL AND doc_type IS NULL AND doc_date IS NULL
                     ELSE days IS NULL AND (doc_type IS NOT NULL OR doc_date IS NOT NULL) END),
  CHECK ((unlocked_until IS NOT NULL) = (action = 'unlock' AND status = 'approved'))
);
CREATE UNIQUE INDEX document_request_one_pending ON support.document_request (document_id) WHERE status = 'pending';
CREATE INDEX document_request_case ON support.document_request (case_id, created_at);
CREATE INDEX document_request_document ON support.document_request (document_id, decided_at DESC);
CREATE INDEX document_request_waiting ON support.document_request (created_at) WHERE status = 'pending';

CREATE FUNCTION support._document_view(d support.document_request) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('id', d.id, 'case_id', d.case_id, 'case_ref', (SELECT ref FROM support.case_item WHERE id = d.case_id), 'client_id', d.client_id,
    'document_id', d.document_id, 'document_name', d.document_name, 'action', d.action, 'days', d.days, 'doc_type', d.doc_type, 'doc_date', d.doc_date,
    'reason', d.reason, 'status', CASE WHEN d.status = 'pending' AND d.expires_at <= clock_timestamp() THEN 'expired' ELSE d.status END,
    'maker', coalesce(iam._email(d.maker_id), 'the client'), 'mine', coalesce(d.maker_id = iam.current_admin(), false), 'checker', iam._email(d.checker_id),
    'decision_note', d.decision_note, 'created_at', d.created_at, 'expires_at', d.expires_at, 'decided_at', d.decided_at,
    'unlocked_until', d.unlocked_until, 'version', d.version)
$$;

CREATE FUNCTION support._document_says(d support.document_request) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE d.action WHEN 'unlock' THEN 'unlock ' || d.document_name || ' for ' || d.days || CASE d.days WHEN 1 THEN ' day' ELSE ' days' END
    ELSE 'correct ' || d.document_name || concat_ws(' and', ': type to ' || replace(d.doc_type, '_', ' '), CASE WHEN d.doc_type IS NULL THEN ':' END || ' date to ' || to_char(d.doc_date, 'DD Mon YYYY')) END
$$;

/** Approves it, writes it on the case and tells the app. The app tells the client. */
CREATE FUNCTION support._document_approve(p_id uuid, p_checker uuid, p_note text) RETURNS support.document_request
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE d support.document_request; v bigint; ev uuid; st record;
BEGIN
  UPDATE support.document_request SET status = 'approved', checker_id = p_checker, decision_note = p_note, decided_at = clock_timestamp(), version = version + 1,
         unlocked_until = CASE WHEN action = 'unlock' THEN clock_timestamp() + make_interval(days => days) END
   WHERE id = p_id RETURNING * INTO d;
  -- Everything decided about this document so far, so that the last message alone is enough.
  SELECT count(*) AS n, max(unlocked_until) AS unlocked_until,
         (array_agg(doc_type ORDER BY decided_at DESC) FILTER (WHERE doc_type IS NOT NULL))[1] AS doc_type,
         (array_agg(doc_date ORDER BY decided_at DESC) FILTER (WHERE doc_date IS NOT NULL))[1] AS doc_date
    INTO st FROM support.document_request WHERE document_id = d.document_id AND status = 'approved';
  v := st.n;
  INSERT INTO support.event (case_id, actor_id, kind, text) VALUES (d.case_id, p_checker, 'document', 'Approved: ' || support._document_says(d) || '. ' || d.reason);
  ev := audit.record('document.approved', 'client_document', d.document_id::text, d.reason, NULL, to_jsonb(d));
  PERFORM outbox.enqueue('document.lock_changed', 'vault_document', d.document_id::text, v, jsonb_build_object(
    'document_id', d.document_id, 'client_id', d.client_id, 'version', v, 'action', d.action, 'reason', d.reason,
    'unlocked_until', st.unlocked_until, 'doc_type', st.doc_type, 'doc_date', st.doc_date,
    'asked_by', coalesce(iam._email(d.maker_id), 'the client'), 'approved_by', iam._email(p_checker), 'approved_by_id', p_checker), ev);
  RETURN d;
END $$;

/** What the borrower app may be asked about this case. Looking at the documents a client sent is recorded. */
CREATE FUNCTION api.case_documents_open(p_case uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c support.case_item;
BEGIN
  PERFORM iam.require('document.request');
  SELECT * INTO c FROM support.case_item WHERE id = p_case;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown case' USING ERRCODE = 'P0002'; END IF;
  IF c.client_id IS NULL THEN RAISE EXCEPTION 'this case has no borrower on it: open a new one with the borrower id' USING ERRCODE = '22023'; END IF;
  PERFORM audit.record('document.listed', 'client', c.client_id::text, 'for case ' || c.ref, NULL, NULL);
  RETURN c.client_id;
END $$;

-- p_document_* come from the app's own list of what this client sent, read by our API just before.
CREATE FUNCTION api.case_document_request(p_case uuid, p_client_id uuid, p_document_id uuid, p_document_name text, p_action text,
  p_days int, p_doc_type text, p_doc_date date, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('document.request'); r text := util.require_reason(p_reason); c support.case_item; d support.document_request; v_client_asked boolean;
BEGIN
  SELECT * INTO c FROM support.case_item WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown case' USING ERRCODE = 'P0002'; END IF;
  IF c.resolved_at IS NOT NULL THEN RAISE EXCEPTION 'this case is %: reopen it first', c.status USING ERRCODE = '22023'; END IF;
  IF c.client_id IS DISTINCT FROM p_client_id THEN RAISE EXCEPTION 'that document belongs to another client' USING ERRCODE = '22023'; END IF;
  IF p_doc_date > support._today() THEN RAISE EXCEPTION 'the document''s date is in the future' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('document:' || p_document_id::text, 0));
  UPDATE support.document_request SET status = 'expired', decided_at = clock_timestamp(), version = version + 1
   WHERE document_id = p_document_id AND status = 'pending' AND expires_at <= clock_timestamp();
  IF EXISTS (SELECT 1 FROM support.document_request WHERE document_id = p_document_id AND status = 'pending') THEN
    RAISE EXCEPTION 'a decision about this document is already waiting' USING ERRCODE = '22023';
  END IF;
  -- One client request is one approval: a second one on the same case needs a second admin.
  v_client_asked := c.document_id IS NOT NULL AND c.document_id = p_document_id AND iam.has_permission(a, 'document.approve')
    AND NOT EXISTS (SELECT 1 FROM support.document_request x WHERE x.case_id = c.id AND x.maker_id IS NULL);
  INSERT INTO support.document_request (case_id, client_id, document_id, document_name, action, days, doc_type, doc_date, reason, maker_id,
                                        status, checker_id, decided_at, unlocked_until)
  VALUES (c.id, c.client_id, p_document_id, p_document_name, p_action, p_days, p_doc_type, p_doc_date, r, CASE WHEN NOT v_client_asked THEN a END,
          CASE WHEN v_client_asked THEN 'approved' ELSE 'pending' END, CASE WHEN v_client_asked THEN a END,
          CASE WHEN v_client_asked THEN clock_timestamp() END, CASE WHEN v_client_asked AND p_action = 'unlock' THEN clock_timestamp() END)
  RETURNING * INTO d;
  IF v_client_asked THEN
    d := support._document_approve(d.id, a, NULL);
  ELSE
    INSERT INTO support.event (case_id, actor_id, kind, text) VALUES (c.id, a, 'document', 'Asked a second admin to ' || support._document_says(d) || '. ' || r);
    PERFORM audit.record('document.requested', 'client_document', d.document_id::text, r, NULL, to_jsonb(d));
  END IF;
  UPDATE support.case_item SET version = version + 1, updated_at = clock_timestamp() WHERE id = c.id;
  RETURN support._document_view(d);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'to unlock, give 1 to 30 days; to correct, give the right type or date' USING ERRCODE = '22023';
END $$;

-- approve | reject (note required) | withdraw
CREATE FUNCTION api.case_document_decide(p_id uuid, p_expected_version bigint, p_op text, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require(CASE WHEN p_op = 'withdraw' THEN 'document.request' ELSE 'document.approve' END);
        d support.document_request; note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF p_op IS NULL OR p_op NOT IN ('approve', 'reject', 'withdraw') THEN RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023'; END IF;
  SELECT * INTO d FROM support.document_request WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown request' USING ERRCODE = 'P0002'; END IF;
  IF d.version <> p_expected_version OR d.status <> 'pending' THEN RAISE EXCEPTION 'this request changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF p_op = 'withdraw' AND d.maker_id <> a THEN RAISE EXCEPTION 'only the admin who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  IF p_op <> 'withdraw' AND d.maker_id = a THEN RAISE EXCEPTION 'four-eyes: you cannot decide your own request' USING ERRCODE = '42501'; END IF;
  IF p_op = 'approve' AND d.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'this request expired: ask again' USING ERRCODE = '22023'; END IF;
  IF p_op = 'approve' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('document:' || d.document_id::text, 0));
    d := support._document_approve(d.id, a, note);
  ELSE
    IF p_op = 'reject' THEN note := util.require_reason(p_note); END IF;
    UPDATE support.document_request SET status = CASE p_op WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END, checker_id = CASE p_op WHEN 'reject' THEN a END,
           decision_note = note, decided_at = clock_timestamp(), version = version + 1 WHERE id = d.id RETURNING * INTO d;
    INSERT INTO support.event (case_id, actor_id, kind, text) VALUES (d.case_id, a, 'document',
      CASE p_op WHEN 'reject' THEN 'Refused to ' ELSE 'Withdrew the request to ' END || support._document_says(d) || coalesce('. ' || note, ''));
    PERFORM audit.record('document.' || d.status, 'client_document', d.document_id::text, note, NULL, to_jsonb(d));
  END IF;
  UPDATE support.case_item SET version = version + 1, updated_at = clock_timestamp() WHERE id = d.case_id;
  RETURN support._document_view(d);
END $$;

-- ── Requests from the app ───────────────────────────────────────────────────
-- p_request is the app's own record, read by our API just before: staff cannot type one.
CREATE FUNCTION api.case_take_from_app(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('case.manage'); v_app_id uuid := (p_request->>'id')::uuid; k text := p_request->>'kind'; v_kind text; t support.target;
        c support.case_item; v_said text := btrim(p_request #>> '{messages,0,body}'); v_at timestamptz := (p_request->>'created_at')::timestamptz;
        v_doc jsonb := nullif(p_request->'document', 'null'::jsonb);
BEGIN
  IF v_app_id IS NULL OR k IS NULL OR k NOT IN ('document', 'problem', 'question', 'complaint') THEN
    RAISE EXCEPTION 'that request could not be read' USING ERRCODE = '22023';
  END IF;
  IF p_request->>'status' = 'withdrawn' THEN RAISE EXCEPTION 'the client has withdrawn this request' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('help:' || v_app_id::text, 0));
  SELECT * INTO c FROM support.case_item WHERE app_request_id = v_app_id;
  IF FOUND THEN RAISE EXCEPTION '% already took this one (%)', iam._email(c.created_by), c.ref USING ERRCODE = '22023'; END IF;
  v_kind := CASE k WHEN 'document' THEN 'problem' ELSE k END;
  SELECT * INTO t FROM support.target WHERE kind = v_kind;
  INSERT INTO support.case_item (kind, category, subject, detail, requester, contact, client_id, channel, received_at, ack_due_at, resolve_due_on,
                                 acknowledged_at, status, owner_id, created_by, app_request_id, app_ref, document_id, document_name)
  VALUES (v_kind, CASE k WHEN 'document' THEN 'document' ELSE 'other' END,
          CASE k WHEN 'document' THEN left('Wrong document sent: ' || coalesce(v_doc->>'file_name', 'removed since'), 120) ELSE left(split_part(v_said, E'\n', 1) || CASE WHEN length(split_part(v_said, E'\n', 1)) < 5 THEN ' (from the app)' ELSE '' END, 120) END,
          v_said, left(p_request->>'name', 120), left(p_request->>'contact', 200), (p_request->>'client_id')::uuid, 'app', v_at,
          v_at + make_interval(hours => t.ack_hours), (v_at AT TIME ZONE 'Indian/Mauritius')::date + t.resolve_days, clock_timestamp(), 'acknowledged', a, a,
          v_app_id, p_request->>'ref', (v_doc->>'id')::uuid, left(v_doc->>'file_name', 300))
  RETURNING * INTO c;
  INSERT INTO support.event (case_id, actor_id, kind, text) VALUES (c.id, a, 'opened',
    'Taken from the app (' || c.app_ref || '), and the client was told. Answer by ' || to_char(c.resolve_due_on, 'DD Mon YYYY') || '.');
  PERFORM audit.record('case.opened', 'support_case', c.ref, c.subject, NULL, jsonb_build_object('ref', c.ref, 'kind', c.kind, 'category', c.category,
    'channel', c.channel, 'client_id', c.client_id, 'app_ref', c.app_ref, 'document_id', c.document_id, 'received_at', c.received_at, 'resolve_due_on', c.resolve_due_on));
  PERFORM support._tell(c.id, a, 'in_review', 'Thank you, we have your request and someone is looking at it. You will have an answer by ' ||
    to_char(greatest(c.resolve_due_on, support._today() + 1), 'FMDD FMMonth') || '.');
  RETURN support._view(c);
END $$;

CREATE FUNCTION api.case_reply(p_id uuid, p_expected_version bigint, p_text text, p_needs_client boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('case.manage'); c support.case_item; t text := btrim(coalesce(p_text, ''));
BEGIN
  SELECT * INTO c FROM support.case_item WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown case' USING ERRCODE = 'P0002'; END IF;
  IF c.version <> p_expected_version THEN RAISE EXCEPTION 'case changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF c.app_request_id IS NULL THEN RAISE EXCEPTION 'this one did not come from the app: write to the person yourself, and note it here' USING ERRCODE = '22023'; END IF;
  IF c.resolved_at IS NOT NULL THEN RAISE EXCEPTION 'this case is %: reopen it to write to the client', c.status USING ERRCODE = '22023'; END IF;
  IF length(t) NOT BETWEEN 5 AND 4000 THEN RAISE EXCEPTION 'write between 5 and 4000 characters' USING ERRCODE = '22023'; END IF;
  INSERT INTO support.event (case_id, actor_id, kind, text) VALUES (c.id, a, 'replied', t);
  PERFORM support._tell(c.id, a, CASE WHEN p_needs_client THEN 'needs_you' ELSE 'in_review' END, t);
  UPDATE support.case_item SET version = version + 1, updated_at = clock_timestamp() WHERE id = c.id RETURNING * INTO c;
  RETURN support._view(c);
END $$;

CREATE OR REPLACE FUNCTION support._view(c support.case_item) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'ref', c.ref, 'kind', c.kind, 'category', c.category, 'subject', c.subject, 'detail', c.detail,
    'requester', c.requester, 'contact', c.contact, 'client_id', c.client_id, 'channel', c.channel,
    'received_at', c.received_at, 'ack_due_at', c.ack_due_at, 'resolve_due_on', c.resolve_due_on,
    'days_left', CASE WHEN c.resolved_at IS NULL THEN c.resolve_due_on - support._today() END,
    'ack_overdue', c.acknowledged_at IS NULL AND c.resolved_at IS NULL AND c.ack_due_at < clock_timestamp(),
    'acknowledged_at', c.acknowledged_at, 'status', c.status, 'outcome', c.outcome, 'upheld', c.upheld, 'redress', c.redress,
    'referred_to', c.referred_to, 'referred_at', c.referred_at, 'resolved_at', c.resolved_at, 'resolved_by', iam._email(c.resolved_by),
    'on_time', CASE WHEN c.resolved_at IS NOT NULL THEN (c.resolved_at AT TIME ZONE 'Indian/Mauritius')::date <= c.resolve_due_on END,
    'owner', iam._email(c.owner_id), 'mine', c.owner_id = iam.current_admin(), 'reopened', c.reopened, 'version', c.version)
  || jsonb_build_object(
    'app_request_id', c.app_request_id, 'app_ref', c.app_ref, 'document_id', c.document_id, 'document_name', c.document_name,
    'documents', coalesce((SELECT jsonb_agg(support._document_view(d) ORDER BY d.created_at) FROM support.document_request d WHERE d.case_id = c.id), '[]'::jsonb),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'by', iam._email(e.actor_id), 'kind', e.kind, 'text', e.text) ORDER BY e.at)
                          FROM support.event e WHERE e.case_id = c.id), '[]'::jsonb))
$$;

/** The cases page: what 0016 gives, what this admin may do with documents, and what waits for a second admin. */
CREATE FUNCTION api.case_page() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v jsonb := api.case_view(); me uuid := iam.current_admin();
BEGIN
  RETURN v || jsonb_build_object(
    'can_request_document', iam.has_permission(me, 'document.request'), 'can_approve_document', iam.has_permission(me, 'document.approve'),
    'waiting_documents', coalesce((SELECT jsonb_agg(support._document_view(d) ORDER BY d.created_at) FROM support.document_request d
                                    WHERE d.status = 'pending' AND d.expires_at > clock_timestamp()), '[]'::jsonb),
    -- Requests from the app that are on somebody's list already, however old: the rest are new.
    'taken', coalesce((SELECT jsonb_agg(c.app_request_id) FROM support.case_item c WHERE c.app_request_id IS NOT NULL
                        AND c.received_at > clock_timestamp() - interval '2 years'), '[]'::jsonb));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA support FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION api.case_documents_open(uuid), api.case_document_request(uuid, uuid, uuid, text, text, int, text, date, text),
  api.case_document_decide(uuid, bigint, text, text), api.case_take_from_app(jsonb), api.case_reply(uuid, bigint, text, boolean), api.case_page() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.case_documents_open(uuid), api.case_document_request(uuid, uuid, uuid, text, text, int, text, date, text),
  api.case_document_decide(uuid, bigint, text, text), api.case_take_from_app(jsonb), api.case_reply(uuid, bigint, text, boolean), api.case_page() TO app_admin_api;
-- Read-only reporting: how many and how fast, never whose or what.
GRANT SELECT (id, case_id, action, days, status, created_at, decided_at, unlocked_until) ON support.document_request TO app_admin_readonly;

-- The email the app sends when we reply (app migration 20261230090000 has the same keys). It can't be turned off by the client.
INSERT INTO config.setting (key, value, value_type, description, label, grp, safer, shown) VALUES
  ('alerts.help.on',      'true', 'boolean', 'Whether clients are emailed when Ficium replies to them. It always shows in the app.', 'Reply from Ficium: email', 'Alerts', 'true', true),
  ('alerts.help.subject', '"Ficium has replied to you"', 'string', 'The subject line. Nothing about what they asked.', 'Reply from Ficium: subject', 'Alerts', NULL, true),
  ('alerts.help.body',    '"There is a reply to what you asked us. Sign in to read it."', 'string', 'The message, after "Hello Priya,". Nothing about what they asked.', 'Reply from Ficium: text', 'Alerts', NULL, true);
