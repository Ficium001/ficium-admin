-- 0020_four_eyes_locks.sql — Ficium locks a bank's four-eyes control ON (portal-api db/109,
-- internal_admin four_eyes.lock / four_eyes.unlock). Same four-eyes workflow and permissions
-- as the other bank changes: one admin asks, a different admin approves, portal-api applies it.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('four_eyes.lock', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Lock one of a bank''s four-eyes controls on, so the bank cannot switch it off'),
  ('four_eyes.unlock', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Lift Ficium''s lock on a bank''s four-eyes control (the control stays on)');
