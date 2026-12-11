-- =============================================================================
-- iam.portal_subject: the id sent to portal-api as maker_sub for four-eyes.
-- It accepted only ficium-auth logins; staff now sign in through Keycloak
-- (realm ficium-staff, ADR 0008 step 3), whose subject is also a UUID. Both
-- forms are accepted while staff move; portal-api compares maker_sub with the
-- verified actor token's sub, which carries the same UUID either way.
-- =============================================================================
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;
CREATE OR REPLACE FUNCTION iam.portal_subject(p_admin uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE s text;
BEGIN
  SELECT auth_subject INTO s FROM iam.admin_user WHERE id = p_admin;
  IF s IS NULL OR s !~ '^(ficium-auth|keycloak):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'this admin is not signed in with a Ficium account' USING ERRCODE = '42501';
  END IF;
  RETURN split_part(s, ':', 2)::uuid;
END $$;
REVOKE EXECUTE ON FUNCTION iam.portal_subject(uuid) FROM PUBLIC;
