-- 0021_app_settings_more.sql — five more app settings on the App settings page
-- (KJ, 18 Dec 2026). App DB migration 20261218240000_app_settings_more adds the
-- same keys and values and must run first.
--
--   Invitations  app.invitation_ttl_days                 shorter is safer
--   Fia          app.fia_model (fixed list), app.fia_max_tokens
--   Compliance   compliance.account_closure_retention_years  never under 7 (FIAMLA);
--                                                          lowering needs a second admin
--   Uploads      kyc.upload_max_mb, app.vault_upload_max_mb  smaller is safer; these are
--                                                          the storage buckets' own limits
--   Markets      app.market_summary_refresh_minutes
--
-- A text setting may now have a fixed list of allowed values (choices).
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

ALTER TABLE config.setting
  ADD COLUMN choices jsonb,
  ADD CONSTRAINT setting_choices CHECK (choices IS NULL
      OR (value_type = 'string' AND jsonb_typeof(choices) = 'array' AND jsonb_array_length(choices) > 0
          AND choices @> jsonb_build_array(value)));

INSERT INTO config.setting (key, value, value_type, description, label, grp, unit, min_value, max_value, safer, shown, choices) VALUES
  ('app.invitation_ttl_days', '7', 'integer', 'Days a joint-request invitation link stays valid',
     'Invitation link valid for', 'Requests', 'days', 1, 30, 'lower', true, NULL),
  ('app.fia_model', '"claude-sonnet-4-6"', 'string', 'The Claude model behind Fia',
     'Fia model', 'Fia', NULL, NULL, NULL, NULL, true,
     '["claude-sonnet-4-6","claude-sonnet-5-5","claude-haiku-5-5","claude-opus-5-5"]'),
  ('app.fia_max_tokens', '800', 'integer', 'Longest Fia chat reply',
     'Longest Fia reply', 'Fia', 'tokens', 200, 2000, NULL, true, NULL),
  ('compliance.account_closure_retention_years', '7', 'integer',
     'Years regulated records are kept after a borrower closes their account (FIAMLA: at least 7). Closing an account is still switched on or off on the server.',
     'Keep records after account closure', 'Compliance', 'years', 7, 50, 'higher', true, NULL),
  ('kyc.upload_max_mb', '5', 'integer', 'Largest identity document or proof of address upload (the storage limit too)',
     'Largest KYC upload', 'KYC', 'MB', 1, 20, 'lower', true, NULL),
  ('app.vault_upload_max_mb', '10', 'integer', 'Largest document vault upload, bank documents included (the storage limit too)',
     'Largest vault upload', 'Documents', 'MB', 1, 50, 'lower', true, NULL),
  ('app.market_summary_refresh_minutes', '15', 'integer', 'Minutes an AI market summary is reused before a new one is made',
     'Refresh AI market summary every', 'Fia', 'minutes', 5, 240, NULL, true, NULL);

CREATE OR REPLACE FUNCTION config._check_value(s config.setting, v jsonb) RETURNS void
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
  IF s.choices IS NOT NULL AND NOT (s.choices @> jsonb_build_array(v)) THEN
    RAISE EXCEPTION '% must be one of the listed options', coalesce(s.label, s.key) USING ERRCODE = '22023';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION api.settings_view(p_history_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('config.read');
BEGIN
  RETURN jsonb_build_object(
    'actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'config.change'),
                              'approve', iam.has_permission(me, 'config.approve')),
    'settings', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', s.key, 'value', s.value, 'type', s.value_type, 'label', s.label, 'group', s.grp,
        'unit', s.unit, 'min', s.min_value, 'max', s.max_value, 'safer', s.safer, 'choices', s.choices,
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
