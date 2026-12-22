-- 0021_country_settings.sql — how each country names, explains and works out the yearly cost of
-- a loan (portal-api db/111 catalog.market_rule, internal_admin market.set). Same four-eyes
-- workflow and permissions as the bank changes: one admin asks, a different admin approves.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('market.set', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Change how a country names, explains and works out the yearly cost of a loan (APR)');
