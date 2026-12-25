-- 0025_answer_days.sql — how many working days a bank has to say yes or no after a client
-- accepts its offer (portal-api db/133, contract 1.15.0). Same four-eyes workflow and
-- permissions as a bank's other settings.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.set_answer_days', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Set how long a bank has to answer a client who accepted');
