-- 0023_client_anonymity.sql — client anonymity is a switch on the App settings page
-- (KJ, 22 Dec 2026). App DB migration 20261222190000_client_anonymity_switch adds the
-- same key and value and must run first.
--
-- On is the safer way: switching it off shows clients' names to banks, so it needs a
-- second admin. Switching it back on applies at once. Either way only new requests follow it.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO config.setting (key, value, value_type, description, label, grp, safer, shown) VALUES
  ('privacy.client_anonymous', 'true', 'boolean',
   'On: banks don''t see who posted a request until the client accepts an offer. Off: banks see the client''s name on new requests, once the client agrees to it before posting. Phone, email, address and ID number stay hidden either way. Requests already posted keep what they were posted with.',
   'Clients are anonymous to banks', 'Privacy', 'true', true);
