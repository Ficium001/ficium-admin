-- 0022_anonymous_bids.sql — one switch for every bank: may banks bid anonymously
-- (KJ, 22 Dec 2026; portal-api db/113). Same four-eyes workflow and permissions as
-- choosing one bank's mode: one admin asks, a different admin approves.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.set_anonymous_bids', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Allow or stop anonymous bids for every bank');
