-- 0027_country_rules.sql — market.set covers every rule of a country, opening it included (portal-api db/147).
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

UPDATE governance.op SET description = 'Change the rules of a country, or open or close it for bidding' WHERE op = 'market.set';
