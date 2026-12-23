-- 0023_client_information.sql — the Client information module: when providers see each
-- identifying item about a client (KJ, 22 Dec 2026). App DB migration
-- 20261222190000_client_information adds the same keys and values and must run first.
--
--   accepted  only once the client accepts that provider's offer
--   bid       a provider that bids with its name, if the client chose to share early
--   posted    every provider, as soon as a request is posted; the client must agree first
--
-- A text setting with a fixed list may now have a safe direction: safer = 'first' means the
-- list runs from safest to least safe. Moving an item later applies at once; moving it earlier
-- needs a second admin, like every other loosening.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

ALTER TABLE config.setting DROP CONSTRAINT setting_safer_check;
ALTER TABLE config.setting
  ADD CONSTRAINT setting_safer_check CHECK (safer IN ('lower', 'higher', 'true', 'false', 'first')),
  ADD CONSTRAINT setting_first_needs_choices CHECK (safer IS DISTINCT FROM 'first' OR choices IS NOT NULL);

CREATE OR REPLACE FUNCTION config._loosens(s config.setting, v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE s.safer
    WHEN 'lower'  THEN v::text::numeric > s.value::text::numeric
    WHEN 'higher' THEN v::text::numeric < s.value::text::numeric
    WHEN 'true'   THEN v = 'false'::jsonb AND s.value = 'true'::jsonb
    WHEN 'false'  THEN v = 'true'::jsonb AND s.value = 'false'::jsonb
    WHEN 'first'  THEN (SELECT min(n) FROM jsonb_array_elements(s.choices) WITH ORDINALITY c(x, n) WHERE x = v)
                     > (SELECT min(n) FROM jsonb_array_elements(s.choices) WITH ORDINALITY c(x, n) WHERE x = s.value)
    ELSE false END
$$;

INSERT INTO config.setting (key, value, value_type, description, label, grp, safer, shown, choices)
SELECT 'client_info.' || f, '"bid"', 'string', 'When banks see the client''s ' || lower(l), l,
       'Client information', 'first', true, '["accepted","bid","posted"]'
  FROM (VALUES ('full_name', 'Name'), ('phone', 'Phone'), ('email', 'Email'), ('address', 'Address'),
               ('date_of_birth', 'Date of birth'), ('document_number', 'ID number')) v(f, l);
