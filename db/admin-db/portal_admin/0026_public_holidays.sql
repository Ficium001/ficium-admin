-- 0026_public_holidays.sql — the public holidays of a country, corrected or confirmed by Ficium (portal-api db/145
-- catalog.public_holiday_year, internal_admin holidays.set). They are loaded online every day; this is for when the
-- source is wrong or a date moves. Same four-eyes workflow and permissions as the other country settings.
SET LOCAL ROLE portal_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO governance.op (op, request_permission, approve_permission, read_permission, description) VALUES
  ('holidays.set', 'institutions.request', 'institutions.approve', 'institutions.read',
   'Correct or confirm the public holidays of a country for one year');

-- The key of the online source, in the register of keys (0012). The key itself is never stored here.
INSERT INTO credential.item (key, label, kind, purpose, env_names, stored_in, used_by, rotate_every_days, note) VALUES
  ('holidays_api_key', 'Public holidays source', 'api_key', 'Loads the public holidays of each country once a day.', 'HOLIDAYS_API_KEY', 'Railway (ficium-portal-api)', 'Portal API', 365, 'From calendarific.com. Without it the lists change only by hand, in Countries.');
