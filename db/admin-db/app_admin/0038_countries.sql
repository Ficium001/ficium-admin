-- 0038_countries.sql — the countries of the borrower app, and a product catalogue for each (KJ, 28 Dec 2026).
-- Until now the app had one country's rules in its code and one catalogue in rupees. App DB migration
-- 20270107090000_home_currency holds them per country (topics market.changed, and catalog.published with a country)
-- and must run first.
--
--  * market.country: currency, time zone, mobile numbers, what the ID card is called, an ordinary monthly salary (the
--    scores compare incomes with it), and whether the country is open. Being set up, changes apply at once. Opening it,
--    and any change to one that is or was open, takes a second admin (market.approve, never the maker), 72 h.
--  * The catalogue tables get a country, and row security keeps every function of 0022 to 0030 inside the country the
--    transaction chose with api.catalog_in(). Nothing chosen: Mauritius, as before.
--  * A new country starts with a copy of another's products: all off, without their info pages and the share of pay loans may take
--    (they tell that country's rules), and with amounts in proportion to the two ordinary salaries. Each is then checked, written and switched on.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

-- ---------------------------------------------------------------- 1. countries
CREATE SCHEMA market;
CREATE TABLE market.country (
  country    text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  currency   text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),   -- fixed: the clients' figures and the products are in it
  rules      jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused')),
  opened_at  timestamptz,
  version    bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES iam.admin_user(id)
);
CREATE TABLE market.change_request (
  id            uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  country       text NOT NULL REFERENCES market.country (country),
  new_rules     jsonb NOT NULL,
  new_status    text NOT NULL CHECK (new_status IN ('draft', 'live', 'paused')),
  old_rules     jsonb NOT NULL,
  old_status    text NOT NULL,
  base_version  bigint NOT NULL,
  reason        text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn','expired')),
  maker_id      uuid NOT NULL REFERENCES iam.admin_user(id),
  checker_id    uuid REFERENCES iam.admin_user(id),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 2000),
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at    timestamptz NOT NULL DEFAULT clock_timestamp() + interval '72 hours',
  decided_at    timestamptz,
  version       bigint NOT NULL DEFAULT 1,
  CHECK (checker_id IS NULL OR checker_id <> maker_id),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved','rejected') OR checker_id IS NOT NULL)
);
CREATE UNIQUE INDEX market_change_one_pending ON market.change_request (country) WHERE status = 'pending';

/** The rules of a country, checked. What may still be empty while it is being set up is not required here. */
CREATE FUNCTION market._check(d jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE k text;
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN PERFORM catalog._fail('country', 'must be an object'); END IF;
  SELECT x INTO k FROM jsonb_object_keys(d) x
   WHERE x NOT IN ('name', 'timezone', 'dial_code', 'mobile_lengths', 'mobile_starts', 'mobile_example', 'id_name', 'ordinary_salary') LIMIT 1;
  IF k IS NOT NULL THEN PERFORM catalog._fail('country', 'unknown rule ' || k); END IF;
  PERFORM catalog._text(d, 'name', 60, true, 'country');
  PERFORM catalog._text(d, 'id_name', 40, true, d->>'name');
  PERFORM catalog._text(d, 'mobile_example', 20, false, d->>'name');
  IF coalesce(d->>'mobile_example', '') !~ '^[0-9X ]*$' THEN PERFORM catalog._fail(d->>'name', 'write the example number with digits, X and spaces, like 7XX XXX XXX'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = d->>'timezone') THEN PERFORM catalog._fail(d->>'name', 'the time zone is like Africa/Nairobi'); END IF;
  IF coalesce(d->>'dial_code', '1') !~ '^[1-9][0-9]{0,3}$' THEN PERFORM catalog._fail(d->>'name', 'the dial code is 1 to 4 digits, without +'); END IF;
  IF coalesce(d->'mobile_lengths', 'null') <> 'null' AND (jsonb_typeof(d->'mobile_lengths') <> 'array' OR jsonb_array_length(d->'mobile_lengths') NOT BETWEEN 1 AND 6
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'mobile_lengths') x WHERE CASE WHEN jsonb_typeof(x) = 'number' THEN (x::text)::numeric NOT IN (4,5,6,7,8,9,10,11,12,13,14) ELSE true END)) THEN
    PERFORM catalog._fail(d->>'name', 'a mobile number has 4 to 14 digits');
  END IF;
  IF coalesce(d->'mobile_starts', 'null') <> 'null' AND (jsonb_typeof(d->'mobile_starts') <> 'array' OR jsonb_array_length(d->'mobile_starts') > 60
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'mobile_starts') x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' !~ '^[0-9]{1,6}$')) THEN
    PERFORM catalog._fail(d->>'name', 'say the first digits of mobile numbers, such as 7, 1');
  END IF;
  IF coalesce(d->'ordinary_salary', 'null') <> 'null' AND (jsonb_typeof(d->'ordinary_salary') <> 'number' OR (d->>'ordinary_salary')::numeric NOT BETWEEN 1 AND 100000000000) THEN
    PERFORM catalog._fail(d->>'name', 'the ordinary salary is an amount each month');
  END IF;
END $$;

INSERT INTO market.country (country, currency, status, opened_at, rules, version) VALUES ('MU', 'MUR', 'live', clock_timestamp(),
  '{"name": "Mauritius", "timezone": "Indian/Mauritius", "dial_code": "230", "mobile_lengths": [8], "mobile_starts": ["5"],
    "mobile_example": "5XXX XXXX", "id_name": "NIC", "ordinary_salary": 50000}', 1);

-- ---------------------------------------------------------------- 2. a catalogue per country
/** The country this transaction works in. '*': every one, for counting only. */
CREATE FUNCTION catalog._country() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT coalesce(nullif(current_setting('catalog.country', true), ''), 'MU') $$;
CREATE FUNCTION catalog._home() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT currency FROM market.country WHERE country = catalog._country() $$;
/** How the audit log names a thing of this catalogue: "leasing" in Mauritius, "KE:leasing" elsewhere. */
CREATE FUNCTION catalog._ref(p text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT CASE WHEN catalog._country() = 'MU' THEN p ELSE catalog._country() || ':' || p END $$;

DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product', 'quiz', 'state', 'change_request'] LOOP
    EXECUTE format('ALTER TABLE catalog.%I ADD COLUMN country text NOT NULL DEFAULT ''MU'' REFERENCES market.country (country)', t);
    EXECUTE format('ALTER TABLE catalog.%I ALTER COLUMN country SET DEFAULT catalog._country()', t);
    EXECUTE format('ALTER TABLE catalog.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE catalog.%I FORCE ROW LEVEL SECURITY', t);   -- the functions run as the owner
    EXECUTE format('CREATE POLICY one_country ON catalog.%I TO app_admin_owner USING (country = catalog._country() OR catalog._country() = ''*'')
                    WITH CHECK (country = catalog._country())', t);
    EXECUTE format('CREATE POLICY read_all ON catalog.%I FOR SELECT TO app_admin_readonly USING (true)', t);
  END LOOP;
END $do$;
ALTER TABLE catalog.product DROP CONSTRAINT product_pkey, ADD PRIMARY KEY (country, code);
ALTER TABLE catalog.quiz DROP CONSTRAINT quiz_pkey, ADD PRIMARY KEY (country, id);
ALTER TABLE catalog.state DROP CONSTRAINT state_pkey, ADD PRIMARY KEY (country, id);
DROP INDEX catalog.catalog_change_one_pending;
CREATE UNIQUE INDEX catalog_change_one_pending ON catalog.change_request (country, code) WHERE status = 'pending';

/** Every country with a catalogue, and what waits there. */
CREATE FUNCTION catalog._countries() RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE was text := catalog._country(); r jsonb;
BEGIN
  PERFORM set_config('catalog.country', '*', true);
  SELECT jsonb_agg(jsonb_build_object('country', m.country, 'name', m.rules->>'name', 'currency', m.currency, 'status', m.status,
           'products', (SELECT count(*) FROM catalog.product p WHERE p.country = m.country),
           'offered', (SELECT count(*) FROM catalog.product p WHERE p.country = m.country AND (p.doc->>'active')::boolean),
           'pending', (SELECT count(*) FROM catalog.change_request d WHERE d.country = m.country AND d.status = 'pending' AND d.expires_at > clock_timestamp()))
         ORDER BY m.country <> 'MU', m.rules->>'name') INTO r FROM market.country m;
  PERFORM set_config('catalog.country', was, true);
  RETURN r;
END $$;

/** Call before the other catalogue functions, in the same transaction. */
CREATE FUNCTION api.catalog_in(p_country text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM iam.require('catalog.read');
  IF NOT EXISTS (SELECT 1 FROM market.country WHERE country = p_country) THEN RAISE EXCEPTION 'unknown country' USING ERRCODE = 'P0002'; END IF;
  PERFORM set_config('catalog.country', p_country, true);
END $$;

/** Rules across products, checked after every change. A country that has offered nothing yet may still offer nothing. */
CREATE OR REPLACE FUNCTION catalog._check_all() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE dup text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog.product WHERE (doc->>'active')::boolean)
     AND (catalog._country() = 'MU' OR (SELECT published_version FROM catalog.state) > 0) THEN
    PERFORM catalog._fail('catalogue', 'at least one product must be offered');
  END IF;
  SELECT a INTO dup FROM catalog.product p, jsonb_array_elements_text(p.doc->'aliases') a GROUP BY a HAVING count(*) > 1 LIMIT 1;
  IF dup IS NOT NULL THEN PERFORM catalog._fail('catalogue', 'the link word "' || dup || '" is used by two products'); END IF;
  SELECT a INTO dup FROM catalog.product p, jsonb_array_elements_text(p.doc->'aliases') a
   WHERE EXISTS (SELECT 1 FROM catalog.product o WHERE o.code = a AND o.code <> p.code) LIMIT 1;
  IF dup IS NOT NULL THEN PERFORM catalog._fail('catalogue', 'the link word "' || dup || '" is another product''s code'); END IF;
  PERFORM catalog._check_quiz((SELECT doc FROM catalog.quiz WHERE id = 'global'));
END $$;

CREATE OR REPLACE FUNCTION catalog._publish(p_event uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v bigint; c text := catalog._country();
BEGIN
  PERFORM catalog._check_all();
  IF NOT EXISTS (SELECT 1 FROM catalog.product WHERE (doc->>'active')::boolean) THEN RETURN 0; END IF;   -- nothing offered yet: nothing to send
  UPDATE catalog.state SET published_version = published_version + 1 WHERE id = 'global' RETURNING published_version INTO v;
  PERFORM outbox.enqueue('catalog.published', 'catalog', CASE WHEN c = 'MU' THEN 'global' ELSE c END, v,
    jsonb_build_object('version', v, 'doc', catalog._doc()) || CASE WHEN c = 'MU' THEN '{}' ELSE jsonb_build_object('country', c) END, p_event);
  RETURN v;
END $$;

/** The catalogue's money is its country's. "pay_or_mur" keeps its name: apps in use read it. It means "or the home currency". */
CREATE OR REPLACE FUNCTION catalog._check_currencies(d jsonb, p_where text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE c jsonb := d->'currencies'; h text := catalog._home();
BEGIN
  IF c IS NOT NULL AND (jsonb_typeof(c) <> 'array' OR jsonb_array_length(c) = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(c) x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' NOT IN (h,'USD','EUR','GBP','ZAR'))
     OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(c) x) <> jsonb_array_length(c)) THEN
    PERFORM catalog._fail(p_where, format('choose at least one currency, each once: %s, USD, EUR, GBP or ZAR', h));
  END IF;
  IF c <> jsonb_build_array(h) AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'questions') q WHERE q->>'type' IN ('amount', 'financing')) THEN
    PERFORM catalog._fail(p_where, format('only %s works here: other currencies need an amount question', h));
  END IF;
  IF d ? 'currencyRule' AND (jsonb_typeof(d->'currencyRule') <> 'string' OR d->>'currencyRule' NOT IN ('pay', 'pay_or_mur', 'any')) THEN
    PERFORM catalog._fail(p_where, 'the currency rule is pay, pay_or_mur or any');
  END IF;
  IF coalesce(d->>'currencyRule', 'any') <> 'any' THEN
    IF d->>'productType' NOT IN ('personal_loan','mortgage','leasing','sme_loan','business_loan','credit_card','overdraft') THEN
      PERFORM catalog._fail(p_where, 'only a loan, a card or an overdraft asks what the client is paid in');
    END IF;
    IF NOT coalesce(c ? h, true) THEN
      PERFORM catalog._fail(p_where, format('keep %s: a client paid in it could not ask for this', h));
    END IF;
  END IF;
  IF d ? 'currencyNote' AND (jsonb_typeof(d->'currencyNote') <> 'string' OR length(btrim(d->>'currencyNote')) NOT BETWEEN 1 AND 240) THEN
    PERFORM catalog._fail(p_where, 'the exchange rate warning can have up to 240 characters');
  END IF;
END $$;
CREATE OR REPLACE FUNCTION catalog._opens_currency(p_old jsonb, p_new jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NOT coalesce(p_old->'currencies', h) @> coalesce(p_new->'currencies', h)
      OR (coalesce(p_new->'currencies', h) <> h
          AND array_position(ARRAY['pay', 'pay_or_mur', 'any'], coalesce(p_new->>'currencyRule', 'any'))
            > array_position(ARRAY['pay', 'pay_or_mur', 'any'], coalesce(p_old->>'currencyRule', 'any')))
    FROM (SELECT jsonb_build_array(catalog._home()) AS h) x
$$;

-- The functions of 0022 that name things in the audit log or show the catalogue.
DO $do$
DECLARE e record; d text; n int;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('catalog._check_product(jsonb)', 1, 'IMMUTABLE', 'STABLE'),
    ('catalog._needs_approval(jsonb,jsonb)', 1, 'IMMUTABLE', 'STABLE'),
    ('catalog._apply(text,jsonb,bigint,text,uuid,jsonb)', 1, '''product'', p_code,', '''product'', catalog._ref(p_code),'),
    ('api.catalog_change_request(text,jsonb,bigint,text)', 1, '''product'', p_code,', '''product'', catalog._ref(p_code),'),
    ('api.catalog_change_approve(uuid,bigint,text)', 2, '''product'', d.code,', '''product'', catalog._ref(d.code),'),
    ('api.catalog_change_reject(uuid,bigint,text)', 1, '''product'', d.code,', '''product'', catalog._ref(d.code),'),
    ('api.catalog_change_withdraw(uuid,bigint)', 1, '''product'', d.code,', '''product'', catalog._ref(d.code),'),
    ('api.catalog_delete_product(text,bigint,text)', 1, '''product'', p_code,', '''product'', catalog._ref(p_code),'),
    ('api.catalog_reorder(text[],text)', 1, '''catalog'', ''global'',', '''catalog'', catalog._ref(''global''),'),
    ('api.catalog_save_quiz(jsonb,bigint,text)', 1, '''catalog'', ''quiz'',', '''catalog'', catalog._ref(''quiz''),'),
    ('catalog._request_view(catalog.change_request)', 1, '''code'', d.code,', '''code'', d.code, ''country'', d.country, ''currency'', catalog._home(),'),
    ('api.catalog_view()', 1, '''published_version'',', '''country'', catalog._country(), ''currency'', catalog._home(), ''countries'', catalog._countries(),
    ''published_version'','),
    ('api.catalog_view()', 1, '''resource'', e.resource_id,', '''resource'', regexp_replace(e.resource_id, ''^[A-Z]{2}:'', ''''),'),
    ('api.catalog_view()', 1, 'WHERE action LIKE ''catalog.%''', 'WHERE action LIKE ''catalog.%''
              AND coalesce(substring(resource_id FROM ''^([A-Z]{2}):''), ''MU'') = catalog._country()')
  ) v(fn, times, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    n := (length(d) - length(replace(d, e.was, ''))) / length(e.was);
    IF n <> e.times THEN RAISE EXCEPTION '0038: found % times, not %, in %: %', n, e.times, e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $do$;

/** An amount in another country's money, with two figures as people write limits (184,300: 180,000), and no more than a product may have. */
CREATE FUNCTION catalog._scaled(p jsonb, p_ratio numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN n < 1 THEN 0 ELSE least(round(round(n, 1 - floor(log(n))::int)), 10000000000) END FROM (SELECT p::text::numeric * p_ratio AS n) x
$$;

/** The first products of a country: another's, to be checked one by one. */
CREATE FUNCTION catalog._copy(p_from text, p_to text, p_ratio numeric, p_actor uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE docs jsonb; q jsonb; f market.country; t market.country; d jsonb; n int := 0; s text;
BEGIN
  SELECT * INTO STRICT f FROM market.country WHERE country = p_from;
  SELECT * INTO STRICT t FROM market.country WHERE country = p_to;
  PERFORM set_config('catalog.country', p_from, true);
  SELECT jsonb_agg(doc ORDER BY sort, code) INTO docs FROM catalog.product;
  SELECT doc INTO q FROM catalog.quiz;
  PERFORM set_config('catalog.country', p_to, true);
  INSERT INTO catalog.state (id) VALUES ('global');
  FOR d IN SELECT x FROM jsonb_array_elements(docs) x LOOP
    n := n + 1;
    -- Its words: that country's name and currency, wherever they are written.
    s := regexp_replace((d - 'currencies' - 'info' - 'maxPaySharePct')::text, '\m' || f.currency || '\M', t.currency, 'g');
    s := replace(s, (to_jsonb(f.rules->>'name') #>> '{}'), replace(to_jsonb(t.rules->>'name')::text, '"', ''));
    INSERT INTO catalog.product (code, sort, updated_by, doc) VALUES (d->>'code', n * 10, p_actor,
      (s::jsonb - 'exampleRatePct') || jsonb_build_object('active', false,
        'minAmount', catalog._scaled(d->'minAmount', p_ratio), 'maxAmount', greatest(catalog._scaled(d->'maxAmount', p_ratio), 1),
        'defaultAmount', catalog._scaled(d->'defaultAmount', p_ratio))
      || CASE WHEN d ? 'currencies' THEN jsonb_build_object('currencies', (SELECT jsonb_agg(c ORDER BY i) FROM
           (SELECT to_jsonb(t.currency) c, 0::bigint i UNION ALL SELECT x, k FROM jsonb_array_elements(d->'currencies') WITH ORDINALITY y(x, k)
             WHERE x #>> '{}' NOT IN (f.currency, t.currency)) z)) ELSE '{}' END);
  END LOOP;
  PERFORM catalog._check_product(doc) FROM catalog.product;
  INSERT INTO catalog.quiz (id, doc, updated_by) VALUES ('global', q || '{"enabled": false}', p_actor);
  PERFORM catalog._check_all();
  RETURN n;
END $$;

-- ---------------------------------------------------------------- 3. api
INSERT INTO iam.permission (code, description) VALUES
  ('market.read',    'View the countries of the borrower app'),
  ('market.change',  'Add a country and change its rules'),
  ('market.approve', 'Approve opening a country or changing one that is open (never your own request)');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('super_admin', 'market.read'), ('super_admin', 'market.change'), ('super_admin', 'market.approve'),
  ('compliance', 'market.read'), ('compliance', 'market.approve'),
  ('operations', 'market.read'), ('read_only', 'market.read');

/** What a country still lacks before it can open, in words. Empty: nothing. */
CREATE FUNCTION market._missing(p_country text, d jsonb) RETURNS text[]
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE was text := catalog._country(); offered boolean;
BEGIN
  PERFORM set_config('catalog.country', p_country, true);
  offered := EXISTS (SELECT 1 FROM catalog.state WHERE published_version > 0);
  PERFORM set_config('catalog.country', was, true);
  RETURN array_remove(ARRAY[CASE WHEN d->>'dial_code' IS NULL THEN 'dial code' END,
    CASE WHEN jsonb_typeof(d->'mobile_lengths') IS DISTINCT FROM 'array' THEN 'digits of a mobile number' END,
    CASE WHEN btrim(coalesce(d->>'mobile_example', '')) = '' THEN 'example of a mobile number' END,
    CASE WHEN d->>'ordinary_salary' IS NULL THEN 'ordinary monthly salary' END,
    CASE WHEN NOT offered AND p_country <> 'MU' THEN 'a product on offer' END], NULL);
END $$;

CREATE FUNCTION market._apply(p_country text, p_rules jsonb, p_status text, p_reason text, p_actor uuid, p_extra jsonb) RETURNS market.country
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE o market.country; s market.country; miss text[];
BEGIN
  PERFORM market._check(p_rules);
  SELECT * INTO o FROM market.country WHERE country = p_country;
  IF p_status = 'live' THEN
    miss := market._missing(p_country, p_rules);
    IF cardinality(miss) > 0 THEN PERFORM catalog._fail(p_rules->>'name', 'can''t open yet. Missing: ' || array_to_string(miss, ', ')); END IF;
  END IF;
  IF p_status = 'draft' AND o.opened_at IS NOT NULL THEN PERFORM catalog._fail(p_rules->>'name', 'has been open: pause it instead'); END IF;
  UPDATE market.country SET rules = p_rules, status = p_status, version = version + 1, updated_at = clock_timestamp(), updated_by = p_actor,
         opened_at = coalesce(opened_at, CASE WHEN p_status = 'live' THEN clock_timestamp() END)
   WHERE country = p_country RETURNING * INTO s;
  PERFORM market._send(s, audit.record('market.changed', 'market', p_country, p_reason,
    jsonb_build_object('rules', o.rules, 'status', o.status), jsonb_build_object('rules', s.rules, 'status', s.status) || coalesce(p_extra, '{}')));
  RETURN s;
END $$;
CREATE FUNCTION market._send(s market.country, p_event uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT outbox.enqueue('market.changed', 'market', s.country, s.version,
    s.rules || jsonb_build_object('country', s.country, 'currency', s.currency, 'status', s.status, 'version', s.version), p_event)
$$;

CREATE FUNCTION market._request_view(d market.change_request) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('id', d.id, 'country', d.country, 'name', d.old_rules->>'name', 'currency', (SELECT currency FROM market.country c WHERE c.country = d.country),
    'new_rules', d.new_rules, 'new_status', d.new_status, 'old_rules', d.old_rules, 'old_status', d.old_status, 'reason', d.reason,
    'status', CASE WHEN d.status = 'pending' AND d.expires_at <= clock_timestamp() THEN 'expired' ELSE d.status END,
    'maker', iam._email(d.maker_id), 'checker', iam._email(d.checker_id), 'decision_note', d.decision_note,
    'created_at', d.created_at, 'expires_at', d.expires_at, 'decided_at', d.decided_at, 'version', d.version, 'mine', d.maker_id = iam.current_admin())
$$;

CREATE FUNCTION api.market_view() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('market.read'); cat jsonb := catalog._countries(); out jsonb := '[]'; c market.country;
BEGIN
  FOR c IN SELECT * FROM market.country ORDER BY country <> 'MU', rules->>'name' LOOP
    out := out || (jsonb_build_object('country', c.country, 'currency', c.currency, 'rules', c.rules, 'status', c.status, 'version', c.version,
      'opened_at', c.opened_at, 'updated_at', c.updated_at, 'updated_by', iam._email(c.updated_by), 'missing', to_jsonb(market._missing(c.country, c.rules)))
      || (SELECT jsonb_build_object('products', x->'products', 'offered', x->'offered') FROM jsonb_array_elements(cat) x WHERE x->>'country' = c.country));
  END LOOP;
  RETURN jsonb_build_object('actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'market.change'), 'approve', iam.has_permission(me, 'market.approve')),
    'countries', out,
    'requests', coalesce((SELECT jsonb_agg(market._request_view(d) ORDER BY d.created_at DESC)
      FROM (SELECT * FROM market.change_request WHERE status = 'pending' OR decided_at > clock_timestamp() - interval '90 days'
            ORDER BY created_at DESC LIMIT 50) d), '[]'),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.chain_pos, 'at', e.occurred_at, 'action', e.action, 'country', e.resource_id,
        'actor', coalesce(iam._email(e.actor_id), 'system'), 'reason', e.reason, 'requested_by', e.after->>'requested_by') ORDER BY e.chain_pos DESC)
      FROM (SELECT * FROM audit.event WHERE action IN ('market.added', 'market.changed') ORDER BY chain_pos DESC LIMIT 100) e), '[]'));
END $$;

/** A new country, closed, with a copy of another's products. The ordinary salary sets the size of their limits. */
CREATE FUNCTION api.market_add(p_country text, p_currency text, p_rules jsonb, p_like text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('market.change'); r text := util.require_reason(p_reason); s market.country; like_salary numeric; n int;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time, as in 0022
  PERFORM market._check(p_rules);
  IF coalesce(p_country, '') !~ '^[A-Z]{2}$' OR coalesce(p_currency, '') !~ '^[A-Z]{3}$' THEN PERFORM catalog._fail('country', 'choose one from the list'); END IF;
  IF EXISTS (SELECT 1 FROM market.country WHERE country = p_country OR rules->>'name' = p_rules->>'name') THEN PERFORM catalog._fail(p_rules->>'name', 'is already on the list'); END IF;
  IF p_rules->>'ordinary_salary' IS NULL THEN PERFORM catalog._fail(p_rules->>'name', 'say what an ordinary monthly salary is: the limits start from it'); END IF;
  SELECT (rules->>'ordinary_salary')::numeric INTO like_salary FROM market.country WHERE country = p_like;
  IF like_salary IS NULL THEN PERFORM catalog._fail(p_rules->>'name', 'choose the country whose products to start from'); END IF;
  INSERT INTO market.country (country, currency, rules, updated_by) VALUES (p_country, p_currency, p_rules, a) RETURNING * INTO s;
  n := catalog._copy(p_like, p_country, (p_rules->>'ordinary_salary')::numeric / like_salary, a);
  PERFORM market._send(s, audit.record('market.added', 'market', p_country, r, NULL,
    jsonb_build_object('rules', s.rules, 'currency', s.currency, 'products', n, 'products_from', p_like)));
END $$;

/** Applies at once while a country is being set up. Refused otherwise: use market_request. */
CREATE FUNCTION api.market_save(p_country text, p_rules jsonb, p_expected_version bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('market.change'); r text := util.require_reason(p_reason); c market.country;
BEGIN
  SELECT * INTO c FROM market.country WHERE country = p_country FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown country' USING ERRCODE = 'P0002'; END IF;
  IF c.version <> p_expected_version THEN RAISE EXCEPTION 'the country changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF c.status <> 'draft' THEN RAISE EXCEPTION 'this country is or was open: a change needs a second admin' USING ERRCODE = '42501'; END IF;
  PERFORM market._apply(p_country, p_rules, 'draft', r, a, NULL);
END $$;

CREATE FUNCTION api.market_request(p_country text, p_rules jsonb, p_status text, p_expected_version bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('market.change'); r text := util.require_reason(p_reason); c market.country; d market.change_request; miss text[];
BEGIN
  SELECT * INTO c FROM market.country WHERE country = p_country FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown country' USING ERRCODE = 'P0002'; END IF;
  IF c.version <> p_expected_version THEN RAISE EXCEPTION 'the country changed since you opened it' USING ERRCODE = '40001'; END IF;
  PERFORM market._check(p_rules);
  IF p_status IS NULL OR p_status NOT IN ('draft', 'live', 'paused') OR (p_status = 'draft') <> (c.opened_at IS NULL AND p_status <> 'live') THEN
    PERFORM catalog._fail(c.rules->>'name', 'can be opened, or paused once it has been open');
  END IF;
  IF p_status = 'draft' THEN RAISE EXCEPTION 'this change does not need approval: save it directly' USING ERRCODE = '22023'; END IF;
  IF p_status = c.status AND p_rules = c.rules THEN PERFORM catalog._fail(c.rules->>'name', 'nothing would change'); END IF;
  IF p_status = 'live' THEN
    miss := market._missing(p_country, p_rules);
    IF cardinality(miss) > 0 THEN PERFORM catalog._fail(c.rules->>'name', 'can''t open yet. Missing: ' || array_to_string(miss, ', ')); END IF;
  END IF;
  UPDATE market.change_request SET status = 'expired', decided_at = clock_timestamp(), version = version + 1
   WHERE country = p_country AND status = 'pending' AND expires_at <= clock_timestamp();
  IF EXISTS (SELECT 1 FROM market.change_request WHERE country = p_country AND status = 'pending') THEN
    RAISE EXCEPTION 'a change to this country is already waiting for approval' USING ERRCODE = '22023';
  END IF;
  INSERT INTO market.change_request (country, new_rules, new_status, old_rules, old_status, base_version, reason, maker_id)
  VALUES (p_country, p_rules, p_status, c.rules, c.status, c.version, r, a) RETURNING * INTO d;
  PERFORM audit.record('market.change_requested', 'market', p_country, r, NULL, to_jsonb(d));
END $$;

/** approve, reject (says why) or withdraw (the maker). */
CREATE FUNCTION api.market_decide(p_id uuid, p_expected_version bigint, p_decision text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require(CASE WHEN p_decision = 'withdraw' THEN 'market.change' ELSE 'market.approve' END);
        d market.change_request; v bigint; why text; note text := nullif(btrim(coalesce(p_note, '')), ''); s text;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject', 'withdraw') THEN RAISE EXCEPTION 'unknown decision' USING ERRCODE = '22023'; END IF;
  IF length(note) > 2000 THEN RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023'; END IF;
  IF p_decision = 'reject' THEN note := util.require_reason(p_note); END IF;
  SELECT * INTO d FROM market.change_request WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown request' USING ERRCODE = 'P0002'; END IF;
  IF d.version <> p_expected_version THEN RAISE EXCEPTION 'request changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF d.status <> 'pending' THEN RAISE EXCEPTION 'this request is already %', d.status USING ERRCODE = '22023'; END IF;
  IF p_decision = 'withdraw' AND d.maker_id <> a THEN RAISE EXCEPTION 'only the person who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  IF p_decision <> 'withdraw' AND d.maker_id = a THEN RAISE EXCEPTION 'four-eyes: you cannot decide your own request' USING ERRCODE = '42501'; END IF;
  s := CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END;
  IF p_decision = 'approve' THEN
    SELECT version INTO v FROM market.country WHERE country = d.country FOR UPDATE;
    why := CASE WHEN d.expires_at <= clock_timestamp() THEN 'expired before approval' WHEN v <> d.base_version THEN 'the country changed after this request was made' END;
    IF why IS NOT NULL THEN s := 'expired'; note := why;
    ELSE PERFORM market._apply(d.country, d.new_rules, d.new_status, d.reason, a, jsonb_build_object('request_id', d.id, 'requested_by', iam._email(d.maker_id)));
    END IF;
  END IF;
  UPDATE market.change_request SET status = s, checker_id = CASE WHEN s IN ('approved', 'rejected') THEN a END, decision_note = note,
         decided_at = clock_timestamp(), version = version + 1 WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('market.change_' || s, 'market', d.country, note, NULL, to_jsonb(d));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA catalog, market FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION api.catalog_in(text), api.market_view(), api.market_add(text, text, jsonb, text, text), api.market_save(text, jsonb, bigint, text),
  api.market_request(text, jsonb, text, bigint, text), api.market_decide(uuid, bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.catalog_in(text), api.market_view(), api.market_add(text, text, jsonb, text, text), api.market_save(text, jsonb, bigint, text),
  api.market_request(text, jsonb, text, bigint, text), api.market_decide(uuid, bigint, text, text) TO app_admin_api;
GRANT USAGE ON SCHEMA market TO app_admin_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA market TO app_admin_readonly;
GRANT EXECUTE ON FUNCTION catalog._country() TO app_admin_readonly;   -- the default of its columns
