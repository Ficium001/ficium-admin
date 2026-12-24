-- 0024_bank_deployment.sql — Ficium sets where a bank's client data is kept: with Ficium, or in the
-- bank's own database (portal-api db/130, ficium-infra ADR 0010). One admin asks, a different admin
-- approves, portal-api applies it. It refuses once the bank has clients: they would have to be moved.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.set_deployment', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Set where a bank''s client data is kept');
