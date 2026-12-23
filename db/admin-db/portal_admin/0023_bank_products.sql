-- 0023_bank_products.sql — which products a bank may bid on (portal-api internal_admin
-- institution.set_products). Same four-eyes workflow and permissions as the bank changes:
-- one admin asks, a different admin approves.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.set_products', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Switch the products a bank may bid on, on or off');
