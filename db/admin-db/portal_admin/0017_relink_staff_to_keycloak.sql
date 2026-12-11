-- =============================================================================
-- Re-link the two Ficium staff admins from ficium-auth to Keycloak (ADR 0008
-- step 3). begin_session binds a login once (auth_subject), so moving to the
-- staff realm needs this reviewed, recorded change; an automatic re-bind by
-- email would let any account holding that email take the admin over.
--
-- Keycloak subjects: realm ficium-staff, both with a verified email, a password
-- and a passkey (checked 10 Dec 2026). Guarded: an admin that exists must be
-- active and still bound to ficium-auth, otherwise nothing changes; an admin
-- absent from this database (a fresh build) is skipped. Each re-link is
-- written to the hash-chained audit log. Undo: the old subjects are in the audit
-- entries (before), restorable by a further reviewed file.
-- =============================================================================
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;
DO $$
DECLARE
  r record;
  target jsonb := '[
    {"email": "kishan.jeebun@ficium.net",  "subject": "keycloak:0cb16a14-6d8f-40f6-9115-e44189ee91dc"},
    {"email": "prakash.jeebun@ficium.net", "subject": "keycloak:63dbc7b7-fb4b-41ad-9699-032499b96d7c"}
  ]';
  t jsonb;
BEGIN
  FOR t IN SELECT * FROM jsonb_array_elements(target) LOOP
    SELECT id, email, status, auth_subject INTO r
      FROM iam.admin_user WHERE lower(email) = t->>'email' FOR UPDATE;
    -- Not here at all (a freshly built database, e.g. production): nothing to re-link.
    IF NOT FOUND THEN RAISE NOTICE 'relink: no admin %, skipped', t->>'email'; CONTINUE; END IF;
    IF r.status <> 'active' THEN RAISE EXCEPTION 'relink: % is %', r.email, r.status; END IF;
    IF r.auth_subject = t->>'subject' THEN CONTINUE; END IF;   -- already re-linked
    IF r.auth_subject NOT LIKE 'ficium-auth:%' THEN
      RAISE EXCEPTION 'relink: % is bound to an unexpected login', r.email;
    END IF;
    UPDATE iam.admin_user SET auth_subject = t->>'subject', version = version + 1 WHERE id = r.id;
    PERFORM audit.record('admin_user.login_relinked', 'admin_user', r.id::text,
      'ADR 0008 step 3: staff sign-in moves from ficium-auth to Keycloak (passkey)',
      jsonb_build_object('auth_subject', r.auth_subject),
      jsonb_build_object('auth_subject', t->>'subject'));
  END LOOP;
END $$;
