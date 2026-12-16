-- 0018_move_to_own_realm.sql — move an existing bank to its own Keycloak realm (ADR 0009).
--
-- institution.move_to_own_realm (portal-api) creates realm bank-<slug>, a new login there for
-- every active member (each emailed to set a password and second factor) and disables their
-- old logins in the shared realm. Four-eyes, same people as approving a bank. One op row on
-- the existing change_request workflow.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.move_to_own_realm', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Move a bank to its own sign-in (its own Keycloak realm and address)')
ON CONFLICT (op) DO NOTHING;
