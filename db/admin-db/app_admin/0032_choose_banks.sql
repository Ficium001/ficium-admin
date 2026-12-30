-- 0032_choose_banks.sql — clients choose which banks see a request (app migration 20270108090000_choose_banks adds the
-- same two keys and values and must run first).
--
-- Off until somebody switches it on. One bank must be left to start with (KJ, 30 Dec 2026); raise it to 2 or more where
-- banks make offers without their name, or a client who leaves out all but one knows whose offer it is. Switching it on, or letting fewer banks be left, takes a second admin.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO config.setting (key, value, value_type, description, label, grp, unit, min_value, max_value, safer, shown) VALUES
  ('banks.choice_on', 'false', 'boolean',
     'Clients can leave banks out of a request, and keep a list of banks they never want to ask. Switch it on once enough banks are live. Switched off again, lists already made still count.',
     'Clients choose their banks', 'Requests', NULL, NULL, NULL, 'false', true),
  ('banks.min_left', '1', 'integer',
     'When a client leaves banks out, at least this many must still see the request. With 1, a client can tell which bank made an offer without its name.',
     'Banks that must be left', 'Requests', 'banks', 1, 20, 'higher', true);
