-- 0020_app_settings.sql — every app setting an admin may change, in one audited place
-- (KJ, 18 Dec 2026). The App DB applies them through the existing
-- 'config.setting_changed' sync; App DB migration 20261218190000_app_settings
-- adds the same keys and values and must run first.
--
-- Each setting is typed and bounded here (and again on the App DB). A setting
-- that protects borrowers has a safe direction (`safer`): moving toward it is
-- immediate, moving away from it (a longer app lock, a shorter password, a
-- higher KYC review threshold, more scans, Fia's daily limit) is a request a
-- second admin approves — the same four-eyes as switching a KYC check off.
--
-- Removed: five bank-side settings nothing ever read (bids, webhooks,
-- marketplace visibility). The bank portal keeps its own rules.
-- Not shown on the page: platform.* (fixed, or not used by the app).
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

-- ---------------------------------------------------------------- 1. shape
ALTER TABLE config.setting DROP CONSTRAINT setting_value_type_check;
ALTER TABLE config.setting DROP CONSTRAINT setting_check;
ALTER TABLE config.setting
  ADD CONSTRAINT setting_value_type_check CHECK (value_type IN ('boolean', 'integer', 'string', 'string_list')),
  ADD CONSTRAINT setting_check CHECK (jsonb_typeof(value) = CASE value_type
      WHEN 'integer' THEN 'number' WHEN 'string_list' THEN 'array' ELSE value_type END),
  ADD COLUMN label     text,
  ADD COLUMN grp       text,
  ADD COLUMN unit      text,
  ADD COLUMN min_value numeric,
  ADD COLUMN max_value numeric,
  -- which way is safer: 'lower' / 'higher' for numbers, 'true' / 'false' for switches
  ADD COLUMN safer     text CHECK (safer IN ('lower', 'higher', 'true', 'false')),
  ADD COLUMN shown     boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT setting_bounds CHECK (value_type <> 'integer'
      OR ((min_value IS NULL OR value::text::numeric >= min_value) AND (max_value IS NULL OR value::text::numeric <= max_value))),
  ADD CONSTRAINT setting_shown_labelled CHECK (NOT shown OR (label IS NOT NULL AND grp IS NOT NULL));

DELETE FROM config.setting
 WHERE key IN ('bid.default_window_minutes', 'bid.max_per_request', 'marketplace.open_to_all',
               'webhook.max_retries', 'webhook.backoff_base_ms');

INSERT INTO config.setting (key, value, value_type, description, label, grp, unit, min_value, max_value, safer, shown) VALUES
  ('app.fia_enabled', 'true', 'boolean', 'Fia, the AI adviser, is available to borrowers',
     'Fia adviser', 'Fia', NULL, NULL, NULL, NULL, true),
  ('app.fia_free_messages', '3', 'integer', 'Fia messages a borrower gets before the free allowance is used',
     'Free Fia messages per month', 'Fia', 'messages', 0, 100, NULL, true),
  ('app.ai_chat_daily_limit', '60', 'integer', 'Fia chat messages per borrower per day (the real cap, enforced by the server)',
     'Fia messages per day', 'Fia', 'per borrower', 0, 1000, 'lower', true),
  ('app.ai_market_daily_limit', '120', 'integer', 'AI market summaries per borrower per day',
     'AI market summaries per day', 'Fia', 'per borrower', 0, 2000, 'lower', true),
  ('security.app_idle_lock_minutes', '15', 'integer', 'Phone app locks after this many minutes without use',
     'App locks after inactivity', 'Security', 'minutes', 1, 60, 'lower', true),
  ('security.app_background_grace_seconds', '60', 'integer', 'Phone app locks when reopened after this long in the background',
     'App locks after time in background', 'Security', 'seconds', 0, 600, 'lower', true),
  ('security.password_min_length', '10', 'integer', 'Minimum password length at signup, reset and change',
     'Minimum password length', 'Security', 'characters', 8, 64, 'higher', true),
  ('kyc.review_risk_score', '30', 'integer', 'A KYC risk score at or above this goes to a person for review',
     'Send to manual review at risk score', 'KYC', 'score', 10, 90, 'lower', true),
  ('kyc.spoof_reject_score', '40', 'integer', 'A selfie spoof score at or above this rejects the KYC',
     'Reject at selfie spoof score', 'KYC', 'score', 20, 100, 'lower', true),
  ('kyc.id_confidence_min', '70', 'integer', 'Minimum confidence that the upload is an identity document',
     'Identity document recognised at', 'KYC', '% confidence', 50, 95, 'higher', true),
  ('kyc.scan_limit_anon_per_hour', '10', 'integer', 'NIC scans per hour per network before sign-in',
     'NIC scans per hour before sign-in', 'KYC', 'per network', 1, 100, 'lower', true),
  ('kyc.scan_limit_user_per_hour', '30', 'integer', 'NIC scans per hour per signed-in borrower',
     'NIC scans per hour after sign-in', 'KYC', 'per borrower', 1, 200, 'lower', true),
  ('kyc.signup_photo_retention_hours', '72', 'integer', 'How long an unclaimed signup NIC photo is kept',
     'Keep an unclaimed signup NIC photo for', 'KYC', 'hours', 1, 168, 'lower', true),
  ('kyc.countries',
     '["Mauritius","Réunion","Madagascar","Seychelles","Comoros","India","South Africa","France","United Kingdom","United States","Canada","China","Other"]',
     'string_list', 'Countries offered for nationality and residence on the KYC form',
     'Countries on the KYC form', 'KYC', NULL, NULL, NULL, NULL, true);

-- ---------------------------------------------------------------- 2. rules
CREATE FUNCTION config._check_value(s config.setting, v jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE n numeric;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'a value is required' USING ERRCODE = '22023'; END IF;
  CASE s.value_type
    WHEN 'boolean' THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION '% must be on or off', s.key USING ERRCODE = '22023'; END IF;
    WHEN 'integer' THEN
      IF jsonb_typeof(v) <> 'number' THEN RAISE EXCEPTION '% must be a whole number', s.key USING ERRCODE = '22023'; END IF;
      n := v::text::numeric;
      IF n % 1 <> 0 THEN RAISE EXCEPTION '% must be a whole number', s.key USING ERRCODE = '22023'; END IF;
      IF (s.min_value IS NOT NULL AND n < s.min_value) OR (s.max_value IS NOT NULL AND n > s.max_value) THEN
        RAISE EXCEPTION '% must be between % and %', coalesce(s.label, s.key), s.min_value, s.max_value USING ERRCODE = '22023';
      END IF;
    WHEN 'string_list' THEN
      IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) = 0 OR jsonb_array_length(v) > 300
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) e
                    WHERE jsonb_typeof(e) <> 'string' OR length(btrim(e #>> '{}')) NOT BETWEEN 1 AND 80)
         OR (SELECT count(DISTINCT lower(e #>> '{}')) FROM jsonb_array_elements(v) e) <> jsonb_array_length(v) THEN
        RAISE EXCEPTION '% must be a list of 1 to 300 different names', coalesce(s.label, s.key) USING ERRCODE = '22023';
      END IF;
    ELSE
      IF jsonb_typeof(v) <> 'string' OR length(v #>> '{}') > 500 THEN RAISE EXCEPTION '% must be short text', s.key USING ERRCODE = '22023'; END IF;
  END CASE;
END $$;

/** True when moving from the current value to v makes things less safe. */
CREATE FUNCTION config._loosens(s config.setting, v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE s.safer
    WHEN 'lower'  THEN v::text::numeric > s.value::text::numeric
    WHEN 'higher' THEN v::text::numeric < s.value::text::numeric
    WHEN 'true'   THEN v = 'false'::jsonb AND s.value = 'true'::jsonb
    WHEN 'false'  THEN v = 'true'::jsonb AND s.value = 'false'::jsonb
    ELSE false END
$$;

CREATE FUNCTION config._apply(p_key text, p_value jsonb, p_expected_version bigint, p_reason text,
                              p_actor uuid, p_extra jsonb) RETURNS config.setting
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE old config.setting; s config.setting; ev uuid;
BEGIN
  SELECT * INTO old FROM config.setting WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown setting %', p_key USING ERRCODE = 'P0002'; END IF;
  IF old.locked THEN
    RAISE EXCEPTION 'setting % is fixed by policy and can only change through a reviewed migration', p_key USING ERRCODE = '42501';
  END IF;
  PERFORM config._check_value(old, p_value);
  UPDATE config.setting SET value = p_value, version = version + 1, updated_by = p_actor
   WHERE key = p_key AND version = p_expected_version RETURNING * INTO s;
  IF NOT FOUND THEN RAISE EXCEPTION 'setting changed since you opened it' USING ERRCODE = '40001'; END IF;
  ev := audit.record('config.setting_changed', 'setting', p_key, p_reason,
                     jsonb_build_object('value', old.value),
                     jsonb_build_object('value', s.value) || coalesce(p_extra, '{}'));
  PERFORM outbox.enqueue('config.setting_changed', 'setting', p_key, s.version,
                         jsonb_build_object('key', s.key, 'value', s.value, 'version', s.version), ev);
  RETURN s;
END $$;

-- Safer or neutral: immediate. Less safe: refused here, use config_change_request.
CREATE OR REPLACE FUNCTION api.config_set(p_key text, p_value jsonb, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('config.change'); r text := util.require_reason(p_reason); cur config.setting;
BEGIN
  PERFORM pg_advisory_xact_lock(7461020);  -- one settings change at a time
  SELECT * INTO cur FROM config.setting WHERE key = p_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown setting %', p_key USING ERRCODE = 'P0002'; END IF;
  PERFORM config._check_value(cur, p_value);
  IF config._loosens(cur, p_value) THEN
    RAISE EXCEPTION 'this makes the app less safe and needs a second admin: request it, then another admin approves'
      USING ERRCODE = '42501';
  END IF;
  RETURN to_jsonb(config._apply(p_key, p_value, p_expected_version, r, a, NULL));
END $$;

-- ---------------------------------------------------------------- 3. four-eyes
INSERT INTO iam.permission (code, description) VALUES
  ('config.approve', 'Approve or reject a settings change that makes the app less safe (never your own request)');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('super_admin', 'config.approve'), ('compliance', 'config.approve');

CREATE TABLE config.change_request (
  id            uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  setting_key   text NOT NULL REFERENCES config.setting(key) ON DELETE CASCADE,
  new_value     jsonb NOT NULL,
  base_version  bigint NOT NULL,
  reason        text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected','withdrawn','expired')),
  maker_id      uuid NOT NULL REFERENCES iam.admin_user(id),
  checker_id    uuid REFERENCES iam.admin_user(id),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 2000),
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at    timestamptz NOT NULL DEFAULT clock_timestamp() + interval '72 hours',
  decided_at    timestamptz,
  version       bigint NOT NULL DEFAULT 1,
  CHECK (checker_id IS NULL OR checker_id <> maker_id),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved','rejected') OR checker_id IS NOT NULL)
);
CREATE UNIQUE INDEX change_request_one_pending ON config.change_request (setting_key) WHERE status = 'pending';

CREATE FUNCTION config._request_view(d config.change_request) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', d.id, 'key', d.setting_key, 'new_value', d.new_value, 'reason', d.reason,
    'status', CASE WHEN d.status = 'pending' AND d.expires_at <= clock_timestamp() THEN 'expired' ELSE d.status END,
    'maker', iam._email(d.maker_id), 'checker', iam._email(d.checker_id),
    'decision_note', d.decision_note, 'created_at', d.created_at, 'expires_at', d.expires_at,
    'decided_at', d.decided_at, 'version', d.version, 'mine', d.maker_id = iam.current_admin())
$$;

CREATE FUNCTION config._lock_request(p_id uuid, p_expected_version bigint) RETURNS config.change_request
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE d config.change_request;
BEGIN
  SELECT * INTO d FROM config.change_request WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown request' USING ERRCODE = 'P0002'; END IF;
  IF d.version <> p_expected_version THEN RAISE EXCEPTION 'request changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF d.status <> 'pending' THEN RAISE EXCEPTION 'this request is already %', d.status USING ERRCODE = '22023'; END IF;
  RETURN d;
END $$;

CREATE FUNCTION api.config_change_request(p_key text, p_value jsonb, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('config.change'); r text := util.require_reason(p_reason);
        s config.setting; d config.change_request;
BEGIN
  PERFORM pg_advisory_xact_lock(7461020);
  SELECT * INTO s FROM config.setting WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown setting %', p_key USING ERRCODE = 'P0002'; END IF;
  IF s.locked THEN RAISE EXCEPTION 'setting % is fixed by policy', p_key USING ERRCODE = '42501'; END IF;
  IF s.version <> p_expected_version THEN RAISE EXCEPTION 'setting changed since you opened it' USING ERRCODE = '40001'; END IF;
  PERFORM config._check_value(s, p_value);
  IF NOT config._loosens(s, p_value) THEN
    RAISE EXCEPTION 'this change does not need approval: save it directly' USING ERRCODE = '22023';
  END IF;
  UPDATE config.change_request SET status = 'expired', decided_at = clock_timestamp(), version = version + 1
   WHERE setting_key = p_key AND status = 'pending' AND expires_at <= clock_timestamp();
  IF EXISTS (SELECT 1 FROM config.change_request WHERE setting_key = p_key AND status = 'pending') THEN
    RAISE EXCEPTION 'a change to this setting is already waiting for approval' USING ERRCODE = '22023';
  END IF;
  INSERT INTO config.change_request (setting_key, new_value, base_version, reason, maker_id)
  VALUES (p_key, p_value, s.version, r, a) RETURNING * INTO d;
  PERFORM audit.record('config.change_requested', 'setting', p_key, r, jsonb_build_object('value', s.value), to_jsonb(d));
  RETURN config._request_view(d);
END $$;

CREATE FUNCTION api.config_change_approve(p_id uuid, p_expected_version bigint, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('config.approve'); d config.change_request; s config.setting;
        note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF length(note) > 2000 THEN RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(7461020);
  d := config._lock_request(p_id, p_expected_version);
  IF d.maker_id = a THEN RAISE EXCEPTION 'four-eyes: you cannot approve your own request' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM config.setting WHERE key = d.setting_key FOR UPDATE;
  IF d.expires_at <= clock_timestamp() OR s.version <> d.base_version THEN
    UPDATE config.change_request
       SET status = 'expired', decided_at = clock_timestamp(), version = version + 1,
           decision_note = CASE WHEN d.expires_at <= clock_timestamp() THEN 'expired before approval'
                                ELSE 'the setting changed after this request was made' END
     WHERE id = d.id RETURNING * INTO d;
    PERFORM audit.record('config.change_expired', 'setting', d.setting_key, d.decision_note, NULL, to_jsonb(d));
    RETURN config._request_view(d);
  END IF;
  PERFORM config._apply(d.setting_key, d.new_value, d.base_version, d.reason, a,
                        jsonb_build_object('request_id', d.id, 'requested_by', iam._email(d.maker_id)));
  UPDATE config.change_request
     SET status = 'approved', checker_id = a, decision_note = note, decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('config.change_approved', 'setting', d.setting_key, note, NULL, to_jsonb(d));
  RETURN config._request_view(d);
END $$;

CREATE FUNCTION api.config_change_reject(p_id uuid, p_expected_version bigint, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('config.approve'); r text := util.require_reason(p_note); d config.change_request;
BEGIN
  d := config._lock_request(p_id, p_expected_version);
  IF d.maker_id = a THEN RAISE EXCEPTION 'you made this request: withdraw it instead' USING ERRCODE = '42501'; END IF;
  UPDATE config.change_request
     SET status = 'rejected', checker_id = a, decision_note = r, decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('config.change_rejected', 'setting', d.setting_key, r, NULL, to_jsonb(d));
  RETURN config._request_view(d);
END $$;

CREATE FUNCTION api.config_change_withdraw(p_id uuid, p_expected_version bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('config.change'); d config.change_request;
BEGIN
  d := config._lock_request(p_id, p_expected_version);
  IF d.maker_id <> a THEN RAISE EXCEPTION 'only the person who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  UPDATE config.change_request SET status = 'withdrawn', decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('config.change_withdrawn', 'setting', d.setting_key, NULL, NULL, to_jsonb(d));
  RETURN config._request_view(d);
END $$;

-- ---------------------------------------------------------------- 4. the page
CREATE FUNCTION api.settings_view(p_history_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('config.read');
BEGIN
  RETURN jsonb_build_object(
    'actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'config.change'),
                              'approve', iam.has_permission(me, 'config.approve')),
    'settings', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', s.key, 'value', s.value, 'type', s.value_type, 'label', s.label, 'group', s.grp,
        'unit', s.unit, 'min', s.min_value, 'max', s.max_value, 'safer', s.safer,
        'description', s.description, 'version', s.version, 'updated_at', s.updated_at,
        'updated_by', iam._email(s.updated_by)) ORDER BY s.grp, s.key)
      FROM config.setting s WHERE s.shown), '[]'),
    'requests', coalesce((SELECT jsonb_agg(config._request_view(d) ORDER BY d.created_at DESC)
      FROM (SELECT * FROM config.change_request
            WHERE status = 'pending' OR decided_at > clock_timestamp() - interval '30 days'
            ORDER BY created_at DESC LIMIT 50) d), '[]'),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', e.chain_pos, 'changed_at', e.occurred_at, 'key', e.resource_id,
        'old_value', e.before->'value', 'new_value', e.after->'value',
        'actor', coalesce(iam._email(e.actor_id), 'system'), 'reason', e.reason,
        'requested_by', e.after->>'requested_by') ORDER BY e.chain_pos DESC)
      FROM (SELECT * FROM audit.event WHERE action = 'config.setting_changed'
            ORDER BY chain_pos DESC LIMIT least(greatest(coalesce(p_history_limit, 100), 1), 500)) e), '[]'));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA config FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  api.config_change_request(text, jsonb, bigint, text), api.config_change_approve(uuid, bigint, text),
  api.config_change_reject(uuid, bigint, text), api.config_change_withdraw(uuid, bigint),
  api.settings_view(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  api.config_change_request(text, jsonb, bigint, text), api.config_change_approve(uuid, bigint, text),
  api.config_change_reject(uuid, bigint, text), api.config_change_withdraw(uuid, bigint),
  api.settings_view(integer)
  TO app_admin_api;
GRANT SELECT ON config.change_request TO app_admin_readonly;
