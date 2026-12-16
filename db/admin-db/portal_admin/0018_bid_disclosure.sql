-- 0018_bid_disclosure.sql — Ficium decides whether a bank bids with its name or
-- anonymously (portal-api db/103, contract 1.11.0). Same four-eyes workflow and
-- permissions as approving or suspending a bank: one admin asks, a different
-- admin approves, portal-api applies it to the bank's next bids.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('institution.set_bid_disclosure', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Make a bank bid with its name or anonymously');
