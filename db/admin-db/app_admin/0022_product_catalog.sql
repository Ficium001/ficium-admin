-- 0022_product_catalog.sql — the product catalogue, editable here (KJ, 18 Dec 2026).
-- Every product a borrower can ask for, its limits, the questions it asks and
-- the "Not sure what fits?" quiz. Until now these were in the app's code.
-- App DB migration 20261218260000_product_catalog adds the same catalogue
-- (same seed) and the topic catalog.published, and must run first.
--
-- Open by design: products can be added, edited, reordered, switched off and
-- deleted; questions can be added, reworded, reordered and removed, with new
-- fields. What is fixed, because banks, the bank portal and scoring read it: a
-- product's productType (one of the App DB's product types), and a field's name
-- once a product uses it (a question can be removed, not renamed in place).
--
-- Four-eyes: switching a product on, and widening the amount or term limits of
-- a product on offer, take a second admin (catalog.approve, never the maker),
-- 72 h, stale if the product changed. Everything else applies at once.
-- Every change is checked here in full, audited, and published to the App DB as
-- one versioned document (outbox topic catalog.published).
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

CREATE SCHEMA catalog;

-- ---------------------------------------------------------------- 1. tables
CREATE TABLE catalog.product (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_-]{1,39}$'),
  sort       integer NOT NULL,
  doc        jsonb NOT NULL CHECK (doc->>'code' = code),   -- the product as the app reads it
  version    bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES iam.admin_user(id)
);
CREATE TABLE catalog.quiz (
  id         text PRIMARY KEY CHECK (id = 'global'),
  doc        jsonb NOT NULL,
  version    bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES iam.admin_user(id)
);
CREATE TABLE catalog.state (
  id                text PRIMARY KEY CHECK (id = 'global'),
  published_version bigint NOT NULL DEFAULT 0
);
CREATE TABLE catalog.change_request (
  id            uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  code          text NOT NULL,                 -- may be a product that does not exist yet
  new_doc       jsonb NOT NULL,
  base_version  bigint NOT NULL,               -- 0 for a new product
  reason        text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected','withdrawn','expired')),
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
CREATE UNIQUE INDEX catalog_change_one_pending ON catalog.change_request (code) WHERE status = 'pending';

-- ---------------------------------------------------------------- 2. checks
CREATE FUNCTION catalog._fail(p_where text, p_msg text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION '%: %', p_where, p_msg USING ERRCODE = '22023'; END $$;

/** Text of 1..max characters (or 0..max when optional). */
CREATE FUNCTION catalog._text(d jsonb, k text, p_max int, p_required boolean, p_where text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
  IF d->k IS NULL OR d->k = 'null'::jsonb THEN
    IF p_required THEN PERFORM catalog._fail(p_where, k || ' is required'); END IF;
    RETURN;
  END IF;
  IF jsonb_typeof(d->k) <> 'string' OR length(d->>k) > p_max OR (p_required AND length(btrim(d->>k)) = 0) THEN
    PERFORM catalog._fail(p_where, k || ' must be text of up to ' || p_max || ' characters');
  END IF;
END $$;

CREATE FUNCTION catalog._int(d jsonb, k text, p_min numeric, p_max numeric, p_where text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE n numeric;
BEGIN
  IF jsonb_typeof(d->k) IS DISTINCT FROM 'number' THEN PERFORM catalog._fail(p_where, k || ' must be a number'); END IF;
  n := (d->>k)::numeric;
  IF n % 1 <> 0 OR n < p_min OR n > p_max THEN
    PERFORM catalog._fail(p_where, k || ' must be a whole number from ' || p_min || ' to ' || p_max);
  END IF;
  RETURN n;
END $$;

/** A list of 2..max short options. */
CREATE FUNCTION catalog._options(v jsonb, p_max int, p_where text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' OR jsonb_array_length(v) NOT BETWEEN 2 AND p_max
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e) <> 'string' OR length(btrim(e #>> '{}')) NOT BETWEEN 1 AND 80)
     OR (SELECT count(DISTINCT e #>> '{}') FROM jsonb_array_elements(v) e) <> jsonb_array_length(v) THEN
    PERFORM catalog._fail(p_where, 'options must be 2 to ' || p_max || ' different answers of up to 80 characters');
  END IF;
END $$;

CREATE FUNCTION catalog._check_product(d jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE w text; q jsonb; i int := 0; qw text; t text; keys text[] := '{}'; k text; g jsonb;
        key_re constant text := '^[a-z][a-z0-9_]{0,39}$';
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN PERFORM catalog._fail('product', 'must be an object'); END IF;
  w := coalesce(d->>'label', d->>'code', 'product');
  IF coalesce(d->>'code', '') !~ '^[a-z][a-z0-9_-]{1,39}$' THEN
    PERFORM catalog._fail(w, 'code must be 2 to 40 lowercase letters, digits, - or _');
  END IF;
  IF coalesce(d->>'productType', '') NOT IN ('personal_loan','sme_loan','mortgage','fixed_deposit','investment_account',
       'business_loan','credit_card','leasing','overdraft','equities','unit_trust','savings_plan','government_bonds',
       'offshore_investment','savings_account','business_account') THEN
    PERFORM catalog._fail(w, 'unknown product type');
  END IF;
  IF jsonb_typeof(d->'active') IS DISTINCT FROM 'boolean' THEN PERFORM catalog._fail(w, 'active must be on or off'); END IF;
  PERFORM catalog._text(d, 'label', 40, true, w);
  PERFORM catalog._text(d, 'hint', 160, false, w);
  IF coalesce(d->>'icon', '') NOT IN ('HandCoins','Building2','Home','PiggyBank','LineChart','Briefcase','CreditCard','Car',
       'Banknote','TrendingUp','Layers','CalendarDays','Landmark','Globe','Wallet','GraduationCap','Plane','Store') THEN
    PERFORM catalog._fail(w, 'unknown icon');
  END IF;
  IF coalesce(d->>'color', '') NOT IN ('ficium','violet','amber','emerald','green','sky','indigo','pink','orange','red','teal','cyan','lime') THEN
    PERFORM catalog._fail(w, 'unknown colour');
  END IF;
  IF catalog._int(d, 'minAmount', 0, 10000000000, w) > catalog._int(d, 'maxAmount', 1, 10000000000, w) THEN
    PERFORM catalog._fail(w, 'the minimum amount is above the maximum');
  END IF;
  IF catalog._int(d, 'defaultAmount', 0, 10000000000, w) NOT BETWEEN (d->>'minAmount')::numeric AND (d->>'maxAmount')::numeric THEN
    PERFORM catalog._fail(w, 'the default amount is outside the limits');
  END IF;
  IF catalog._int(d, 'minTerm', 1, 600, w) > catalog._int(d, 'maxTerm', 1, 600, w) THEN
    PERFORM catalog._fail(w, 'the shortest term is above the longest');
  END IF;
  IF catalog._int(d, 'defaultTerm', 1, 600, w) NOT BETWEEN (d->>'minTerm')::numeric AND (d->>'maxTerm')::numeric THEN
    PERFORM catalog._fail(w, 'the default term is outside the limits');
  END IF;
  PERFORM catalog._int(d, 'typicalMaxFinancedPct', 1, 100, w);
  IF jsonb_typeof(d->'aliases') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'aliases') > 10
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'aliases') a WHERE jsonb_typeof(a) <> 'string' OR (a #>> '{}') !~ key_re) THEN
    PERFORM catalog._fail(w, 'link words must be up to 10 lowercase words');
  END IF;
  IF jsonb_typeof(d->'questions') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'questions') NOT BETWEEN 1 AND 30 THEN
    PERFORM catalog._fail(w, 'a product asks 1 to 30 questions');
  END IF;

  FOR q IN SELECT * FROM jsonb_array_elements(d->'questions') LOOP
    i := i + 1;
    qw := w || ', question ' || i;
    t := coalesce(q->>'type', '');
    IF t NOT IN ('amount','term','select','text','number','financing','choices') THEN PERFORM catalog._fail(qw, 'unknown question type'); END IF;
    k := coalesce(q->>'key', '');
    IF NOT (k ~ key_re OR k IN ('__amount','__term','__what')) THEN PERFORM catalog._fail(qw, 'the field name must be lowercase letters, digits and _'); END IF;
    IF t IN ('amount','financing') AND k <> '__amount' THEN PERFORM catalog._fail(qw, 'the amount uses the field __amount'); END IF;
    IF t = 'term' AND k <> '__term' THEN PERFORM catalog._fail(qw, 'the term uses the field __term'); END IF;
    IF t NOT IN ('amount','financing') AND k = '__amount' THEN PERFORM catalog._fail(qw, '__amount is only for the amount'); END IF;
    IF t <> 'term' AND k = '__term' THEN PERFORM catalog._fail(qw, '__term is only for the term'); END IF;
    PERFORM catalog._text(q, 'question', 200, true, qw);
    PERFORM catalog._text(q, 'subtext', 300, false, qw);
    PERFORM catalog._text(q, 'placeholder', 80, false, qw);
    IF q ? 'required' AND jsonb_typeof(q->'required') <> 'boolean' THEN PERFORM catalog._fail(qw, 'required must be yes or no'); END IF;

    IF t = 'select' THEN PERFORM catalog._options(q->'options', 20, qw); END IF;
    IF t = 'choices' THEN
      IF jsonb_typeof(q->'groups') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'groups') NOT BETWEEN 1 AND 4 THEN
        PERFORM catalog._fail(qw, 'a page of choices has 1 to 4 groups');
      END IF;
      FOR g IN SELECT * FROM jsonb_array_elements(q->'groups') LOOP
        IF coalesce(g->>'key', '') !~ key_re THEN PERFORM catalog._fail(qw, 'each group needs a field name'); END IF;
        PERFORM catalog._text(g, 'label', 80, true, qw);
        PERFORM catalog._options(g->'options', 12, qw);
        IF g->>'key' = ANY (keys) THEN PERFORM catalog._fail(qw, 'the field "' || (g->>'key') || '" is asked twice'); END IF;
        keys := keys || (g->>'key');
      END LOOP;
    ELSE
      IF k = ANY (keys) THEN PERFORM catalog._fail(qw, 'the field "' || k || '" is asked twice'); END IF;
      keys := keys || k;
    END IF;
    IF t = 'financing' THEN
      IF coalesce(q->>'costKey', '') !~ key_re THEN PERFORM catalog._fail(qw, 'the price step needs a field for the price'); END IF;
      IF q->>'costKey' = ANY (keys) OR 'deposit_amount' = ANY (keys) THEN PERFORM catalog._fail(qw, 'the price fields are asked twice'); END IF;
      keys := keys || (q->>'costKey') || 'deposit_amount'::text;
      PERFORM catalog._text(q, 'costLabel', 60, false, qw);
      PERFORM catalog._text(q, 'fallbackQuestion', 200, false, qw);
      IF q ? 'costLabels' AND (coalesce(q->'costLabels'->>'key', '') !~ key_re OR jsonb_typeof(q->'costLabels'->'labels') IS DISTINCT FROM 'object') THEN
        PERFORM catalog._fail(qw, 'price names by answer need a field and a list of names');
      END IF;
      IF q ? 'financeWhen' AND (coalesce(q->'financeWhen'->>'key', '') !~ key_re
          OR jsonb_typeof(q->'financeWhen'->'values') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'financeWhen'->'values') = 0) THEN
        PERFORM catalog._fail(qw, '"only for these answers" needs a field and at least one answer');
      END IF;
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION catalog._check_quiz(d jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE b jsonb; prev numeric := NULL; n int := 0; total int; q jsonb; i int := 0;
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR jsonb_typeof(d->'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM catalog._fail('quiz', 'must say whether it is on');
  END IF;
  IF jsonb_typeof(d->'questions') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'questions') NOT BETWEEN 1 AND 8 THEN
    PERFORM catalog._fail('quiz', 'has 1 to 8 questions');
  END IF;
  FOR q IN SELECT * FROM jsonb_array_elements(d->'questions') LOOP
    i := i + 1;
    IF coalesce(q->>'key', '') !~ '^[a-z][a-z0-9_]{0,39}$' THEN PERFORM catalog._fail('quiz question ' || i, 'needs a field name'); END IF;
    PERFORM catalog._text(q, 'question', 200, true, 'quiz question ' || i);
    PERFORM catalog._text(q, 'subtext', 300, false, 'quiz question ' || i);
    IF jsonb_typeof(q->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'options') NOT BETWEEN 2 AND 6
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(q->'options') o
                  WHERE length(btrim(coalesce(o->>'label', ''))) NOT BETWEEN 1 AND 80
                     OR jsonb_typeof(o->'score') IS DISTINCT FROM 'number' OR (o->>'score')::numeric NOT BETWEEN 0 AND 10
                     OR (o->>'score')::numeric % 1 <> 0) THEN
      PERFORM catalog._fail('quiz question ' || i, 'has 2 to 6 answers, each with a score from 0 to 10');
    END IF;
  END LOOP;
  IF jsonb_typeof(d->'buckets') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'buckets') NOT BETWEEN 1 AND 6 THEN
    PERFORM catalog._fail('quiz', 'has 1 to 6 results');
  END IF;
  total := jsonb_array_length(d->'buckets');
  FOR b IN SELECT * FROM jsonb_array_elements(d->'buckets') LOOP
    n := n + 1;
    IF coalesce(b->>'key', '') !~ '^[a-z][a-z0-9_]{0,39}$' THEN PERFORM catalog._fail('quiz result ' || n, 'needs a field name'); END IF;
    PERFORM catalog._text(b, 'label', 60, true, 'quiz result ' || n);
    PERFORM catalog._text(b, 'blurb', 300, false, 'quiz result ' || n);
    IF n < total THEN
      IF jsonb_typeof(b->'upToScore') IS DISTINCT FROM 'number' THEN PERFORM catalog._fail('quiz result ' || n, 'needs the highest score it takes'); END IF;
      IF prev IS NOT NULL AND (b->>'upToScore')::numeric <= prev THEN PERFORM catalog._fail('quiz result ' || n, 'scores must go up from one result to the next'); END IF;
      prev := (b->>'upToScore')::numeric;
    ELSIF b->'upToScore' IS NOT NULL AND b->'upToScore' <> 'null'::jsonb THEN
      PERFORM catalog._fail('quiz result ' || n, 'the last result takes every remaining score');
    END IF;
    IF jsonb_typeof(b->'products') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'products') NOT BETWEEN 1 AND 6
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(b->'products') c WHERE NOT EXISTS (SELECT 1 FROM catalog.product p WHERE p.code = c)) THEN
      PERFORM catalog._fail('quiz result ' || n, 'recommends 1 to 6 products that exist');
    END IF;
  END LOOP;
END $$;

/** Rules across products, checked after every change. */
CREATE FUNCTION catalog._check_all() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE dup text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog.product WHERE (doc->>'active')::boolean) THEN
    PERFORM catalog._fail('catalogue', 'at least one product must be offered');
  END IF;
  SELECT a INTO dup FROM catalog.product p, jsonb_array_elements_text(p.doc->'aliases') a GROUP BY a HAVING count(*) > 1 LIMIT 1;
  IF dup IS NOT NULL THEN PERFORM catalog._fail('catalogue', 'the link word "' || dup || '" is used by two products'); END IF;
  SELECT a INTO dup FROM catalog.product p, jsonb_array_elements_text(p.doc->'aliases') a
   WHERE EXISTS (SELECT 1 FROM catalog.product o WHERE o.code = a AND o.code <> p.code) LIMIT 1;
  IF dup IS NOT NULL THEN PERFORM catalog._fail('catalogue', 'the link word "' || dup || '" is another product''s code'); END IF;
  PERFORM catalog._check_quiz((SELECT doc FROM catalog.quiz WHERE id = 'global'));
END $$;

/** Switching a product on, or widening the limits of one on offer, takes a second admin. */
CREATE FUNCTION catalog._needs_approval(p_old jsonb, p_new jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((p_new->>'active')::boolean, false) AND (
       p_old IS NULL OR NOT coalesce((p_old->>'active')::boolean, false)
    OR (p_new->>'minAmount')::numeric < (p_old->>'minAmount')::numeric
    OR (p_new->>'maxAmount')::numeric > (p_old->>'maxAmount')::numeric
    OR (p_new->>'minTerm')::numeric   < (p_old->>'minTerm')::numeric
    OR (p_new->>'maxTerm')::numeric   > (p_old->>'maxTerm')::numeric)
$$;

-- ---------------------------------------------------------------- 3. publish
CREATE FUNCTION catalog._doc() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('version', 1,
    'products', coalesce((SELECT jsonb_agg(doc ORDER BY sort, code) FROM catalog.product), '[]'),
    'quiz', (SELECT doc FROM catalog.quiz WHERE id = 'global'))
$$;

CREATE FUNCTION catalog._publish(p_event uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v bigint;
BEGIN
  PERFORM catalog._check_all();
  UPDATE catalog.state SET published_version = published_version + 1 WHERE id = 'global' RETURNING published_version INTO v;
  PERFORM outbox.enqueue('catalog.published', 'catalog', 'global', v,
                         jsonb_build_object('version', v, 'doc', catalog._doc()), p_event);
  RETURN v;
END $$;

/** Writes one product (new or changed), audits it and publishes the catalogue. */
CREATE FUNCTION catalog._apply(p_code text, p_doc jsonb, p_expected_version bigint, p_reason text,
                               p_actor uuid, p_extra jsonb) RETURNS catalog.product
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE old catalog.product; s catalog.product; ev uuid; next_sort int;
BEGIN
  PERFORM catalog._check_product(p_doc);
  IF p_doc->>'code' <> p_code THEN PERFORM catalog._fail(p_code, 'the code cannot change'); END IF;
  SELECT * INTO old FROM catalog.product WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN
    IF p_expected_version <> 0 THEN RAISE EXCEPTION 'this product no longer exists' USING ERRCODE = '40001'; END IF;
    SELECT coalesce(max(sort), 0) + 10 INTO next_sort FROM catalog.product;
    INSERT INTO catalog.product (code, sort, doc, updated_by) VALUES (p_code, next_sort, p_doc, p_actor) RETURNING * INTO s;
  ELSE
    IF old.version <> p_expected_version THEN RAISE EXCEPTION 'product changed since you opened it' USING ERRCODE = '40001'; END IF;
    IF old.doc->>'productType' <> p_doc->>'productType' THEN
      PERFORM catalog._fail(p_code, 'the product type cannot change: banks read it (make a new product instead)');
    END IF;
    UPDATE catalog.product SET doc = p_doc, version = version + 1, updated_at = clock_timestamp(), updated_by = p_actor
     WHERE code = p_code RETURNING * INTO s;
  END IF;
  ev := audit.record('catalog.product_saved', 'product', p_code, p_reason,
                     CASE WHEN old.code IS NULL THEN NULL ELSE jsonb_build_object('doc', old.doc) END,
                     jsonb_build_object('doc', s.doc) || coalesce(p_extra, '{}'));
  PERFORM catalog._publish(ev);
  RETURN s;
END $$;

-- ---------------------------------------------------------------- 4. api
INSERT INTO iam.permission (code, description) VALUES
  ('catalog.read',    'View the product catalogue'),
  ('catalog.change',  'Change the product catalogue: products, questions, quiz'),
  ('catalog.approve', 'Approve switching a product on or widening its limits (never your own request)');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('super_admin', 'catalog.read'), ('super_admin', 'catalog.change'), ('super_admin', 'catalog.approve'),
  ('compliance', 'catalog.read'), ('compliance', 'catalog.approve'),
  ('operations', 'catalog.read'), ('read_only', 'catalog.read');

CREATE FUNCTION catalog._request_view(d catalog.change_request) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', d.id, 'code', d.code, 'new_doc', d.new_doc, 'reason', d.reason,
    'current_doc', (SELECT doc FROM catalog.product WHERE code = d.code),
    'status', CASE WHEN d.status = 'pending' AND d.expires_at <= clock_timestamp() THEN 'expired' ELSE d.status END,
    'maker', iam._email(d.maker_id), 'checker', iam._email(d.checker_id),
    'decision_note', d.decision_note, 'created_at', d.created_at, 'expires_at', d.expires_at,
    'decided_at', d.decided_at, 'version', d.version, 'mine', d.maker_id = iam.current_admin())
$$;

CREATE FUNCTION api.catalog_view() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('catalog.read');
BEGIN
  RETURN jsonb_build_object(
    'actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'catalog.change'),
                              'approve', iam.has_permission(me, 'catalog.approve')),
    'published_version', (SELECT published_version FROM catalog.state WHERE id = 'global'),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', p.code, 'sort', p.sort, 'doc', p.doc, 'version', p.version,
        'updated_at', p.updated_at, 'updated_by', iam._email(p.updated_by)) ORDER BY p.sort, p.code)
      FROM catalog.product p), '[]'),
    'quiz', (SELECT jsonb_build_object('doc', doc, 'version', version, 'updated_at', updated_at,
                                       'updated_by', iam._email(updated_by)) FROM catalog.quiz WHERE id = 'global'),
    'requests', coalesce((SELECT jsonb_agg(catalog._request_view(d) ORDER BY d.created_at DESC)
      FROM (SELECT * FROM catalog.change_request
            WHERE status = 'pending' OR decided_at > clock_timestamp() - interval '30 days'
            ORDER BY created_at DESC LIMIT 50) d), '[]'),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', e.chain_pos, 'at', e.occurred_at, 'action', e.action, 'resource', e.resource_id,
        'actor', coalesce(iam._email(e.actor_id), 'system'), 'reason', e.reason,
        'requested_by', e.after->>'requested_by') ORDER BY e.chain_pos DESC)
      FROM (SELECT * FROM audit.event WHERE action LIKE 'catalog.%'
            ORDER BY chain_pos DESC LIMIT 100) e), '[]'));
END $$;

/** Saves a product. Refused when it needs a second admin: use catalog_change_request. */
CREATE FUNCTION api.catalog_save_product(p_code text, p_doc jsonb, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); r text := util.require_reason(p_reason); cur jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);   -- one catalogue change at a time
  PERFORM catalog._check_product(p_doc);
  SELECT doc INTO cur FROM catalog.product WHERE code = p_code;
  IF catalog._needs_approval(cur, p_doc) THEN
    RAISE EXCEPTION 'switching a product on or widening its limits needs a second admin: request it, then another admin approves'
      USING ERRCODE = '42501';
  END IF;
  RETURN to_jsonb(catalog._apply(p_code, p_doc, p_expected_version, r, a, NULL));
END $$;

CREATE FUNCTION api.catalog_change_request(p_code text, p_doc jsonb, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); r text := util.require_reason(p_reason);
        cur catalog.product; d catalog.change_request;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);
  PERFORM catalog._check_product(p_doc);
  IF p_doc->>'code' <> p_code THEN PERFORM catalog._fail(p_code, 'the code cannot change'); END IF;
  SELECT * INTO cur FROM catalog.product WHERE code = p_code;
  IF coalesce(cur.version, 0) <> p_expected_version THEN RAISE EXCEPTION 'product changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF cur.code IS NOT NULL AND cur.doc->>'productType' <> p_doc->>'productType' THEN
    PERFORM catalog._fail(p_code, 'the product type cannot change: banks read it (make a new product instead)');
  END IF;
  IF NOT catalog._needs_approval(cur.doc, p_doc) THEN
    RAISE EXCEPTION 'this change does not need approval: save it directly' USING ERRCODE = '22023';
  END IF;
  UPDATE catalog.change_request SET status = 'expired', decided_at = clock_timestamp(), version = version + 1
   WHERE code = p_code AND status = 'pending' AND expires_at <= clock_timestamp();
  IF EXISTS (SELECT 1 FROM catalog.change_request WHERE code = p_code AND status = 'pending') THEN
    RAISE EXCEPTION 'a change to this product is already waiting for approval' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.change_request (code, new_doc, base_version, reason, maker_id)
  VALUES (p_code, p_doc, p_expected_version, r, a) RETURNING * INTO d;
  PERFORM audit.record('catalog.change_requested', 'product', p_code, r,
                       CASE WHEN cur.code IS NULL THEN NULL ELSE jsonb_build_object('doc', cur.doc) END, to_jsonb(d));
  RETURN catalog._request_view(d);
END $$;

CREATE FUNCTION catalog._lock_request(p_id uuid, p_expected_version bigint) RETURNS catalog.change_request
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE d catalog.change_request;
BEGIN
  SELECT * INTO d FROM catalog.change_request WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown request' USING ERRCODE = 'P0002'; END IF;
  IF d.version <> p_expected_version THEN RAISE EXCEPTION 'request changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF d.status <> 'pending' THEN RAISE EXCEPTION 'this request is already %', d.status USING ERRCODE = '22023'; END IF;
  RETURN d;
END $$;

CREATE FUNCTION api.catalog_change_approve(p_id uuid, p_expected_version bigint, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.approve'); d catalog.change_request; cur_version bigint;
        note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF length(note) > 2000 THEN RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(7461022);
  d := catalog._lock_request(p_id, p_expected_version);
  IF d.maker_id = a THEN RAISE EXCEPTION 'four-eyes: you cannot approve your own request' USING ERRCODE = '42501'; END IF;
  SELECT version INTO cur_version FROM catalog.product WHERE code = d.code FOR UPDATE;
  IF d.expires_at <= clock_timestamp() OR coalesce(cur_version, 0) <> d.base_version THEN
    UPDATE catalog.change_request
       SET status = 'expired', decided_at = clock_timestamp(), version = version + 1,
           decision_note = CASE WHEN d.expires_at <= clock_timestamp() THEN 'expired before approval'
                                ELSE 'the product changed after this request was made' END
     WHERE id = d.id RETURNING * INTO d;
    PERFORM audit.record('catalog.change_expired', 'product', d.code, d.decision_note, NULL, to_jsonb(d));
    RETURN catalog._request_view(d);
  END IF;
  PERFORM catalog._apply(d.code, d.new_doc, d.base_version, d.reason, a,
                         jsonb_build_object('request_id', d.id, 'requested_by', iam._email(d.maker_id)));
  UPDATE catalog.change_request
     SET status = 'approved', checker_id = a, decision_note = note, decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('catalog.change_approved', 'product', d.code, note, NULL, to_jsonb(d));
  RETURN catalog._request_view(d);
END $$;

CREATE FUNCTION api.catalog_change_reject(p_id uuid, p_expected_version bigint, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.approve'); r text := util.require_reason(p_note); d catalog.change_request;
BEGIN
  d := catalog._lock_request(p_id, p_expected_version);
  IF d.maker_id = a THEN RAISE EXCEPTION 'you made this request: withdraw it instead' USING ERRCODE = '42501'; END IF;
  UPDATE catalog.change_request
     SET status = 'rejected', checker_id = a, decision_note = r, decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('catalog.change_rejected', 'product', d.code, r, NULL, to_jsonb(d));
  RETURN catalog._request_view(d);
END $$;

CREATE FUNCTION api.catalog_change_withdraw(p_id uuid, p_expected_version bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); d catalog.change_request;
BEGIN
  d := catalog._lock_request(p_id, p_expected_version);
  IF d.maker_id <> a THEN RAISE EXCEPTION 'only the person who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  UPDATE catalog.change_request SET status = 'withdrawn', decided_at = clock_timestamp(), version = version + 1
   WHERE id = d.id RETURNING * INTO d;
  PERFORM audit.record('catalog.change_withdrawn', 'product', d.code, NULL, NULL, to_jsonb(d));
  RETURN catalog._request_view(d);
END $$;

/** Deletes a product. Refused while the quiz recommends it (take it out of the quiz first). */
CREATE FUNCTION api.catalog_delete_product(p_code text, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); r text := util.require_reason(p_reason); old catalog.product; ev uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);
  SELECT * INTO old FROM catalog.product WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown product' USING ERRCODE = 'P0002'; END IF;
  IF old.version <> p_expected_version THEN RAISE EXCEPTION 'product changed since you opened it' USING ERRCODE = '40001'; END IF;
  IF EXISTS (SELECT 1 FROM catalog.quiz q, jsonb_array_elements(q.doc->'buckets') b, jsonb_array_elements_text(b->'products') c
             WHERE c = p_code) THEN
    PERFORM catalog._fail(old.doc->>'label', 'the quiz recommends this product: take it out of the quiz first');
  END IF;
  UPDATE catalog.change_request SET status = 'withdrawn', decided_at = clock_timestamp(), version = version + 1
   WHERE code = p_code AND status = 'pending';
  DELETE FROM catalog.product WHERE code = p_code;
  ev := audit.record('catalog.product_deleted', 'product', p_code, r, jsonb_build_object('doc', old.doc), NULL);
  PERFORM catalog._publish(ev);
  RETURN jsonb_build_object('deleted', p_code);
END $$;

/** The order products are offered in: every product, each once. */
CREATE FUNCTION api.catalog_reorder(p_codes text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); r text := util.require_reason(p_reason); ev uuid; before jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);
  IF p_codes IS NULL OR cardinality(p_codes) <> (SELECT count(*) FROM catalog.product)
     OR (SELECT count(DISTINCT c) FROM unnest(p_codes) c) <> cardinality(p_codes)
     OR EXISTS (SELECT 1 FROM unnest(p_codes) c WHERE NOT EXISTS (SELECT 1 FROM catalog.product p WHERE p.code = c)) THEN
    PERFORM catalog._fail('order', 'list every product once');
  END IF;
  SELECT jsonb_agg(code ORDER BY sort, code) INTO before FROM catalog.product;
  UPDATE catalog.product p SET sort = o.n * 10, updated_by = a
    FROM unnest(p_codes) WITH ORDINALITY o(code, n) WHERE p.code = o.code;
  ev := audit.record('catalog.reordered', 'catalog', 'global', r, jsonb_build_object('order', before), jsonb_build_object('order', to_jsonb(p_codes)));
  PERFORM catalog._publish(ev);
  RETURN jsonb_build_object('order', to_jsonb(p_codes));
END $$;

CREATE FUNCTION api.catalog_save_quiz(p_doc jsonb, p_expected_version bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('catalog.change'); r text := util.require_reason(p_reason); old catalog.quiz; s catalog.quiz; ev uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(7461022);
  PERFORM catalog._check_quiz(p_doc);
  SELECT * INTO old FROM catalog.quiz WHERE id = 'global' FOR UPDATE;
  IF old.version <> p_expected_version THEN RAISE EXCEPTION 'the quiz changed since you opened it' USING ERRCODE = '40001'; END IF;
  UPDATE catalog.quiz SET doc = p_doc, version = version + 1, updated_at = clock_timestamp(), updated_by = a
   WHERE id = 'global' RETURNING * INTO s;
  ev := audit.record('catalog.quiz_saved', 'catalog', 'quiz', r, jsonb_build_object('doc', old.doc), jsonb_build_object('doc', s.doc));
  PERFORM catalog._publish(ev);
  RETURN to_jsonb(s);
END $$;

-- ---------------------------------------------------------------- 5. seed
-- The setup the app had in code; the App DB has the same at catalogue version 0.
INSERT INTO catalog.state (id, published_version) VALUES ('global', 0);
INSERT INTO catalog.product (code, sort, doc) VALUES
  ('personal_loan', 0, '{"code": "personal_loan", "productType": "personal_loan", "active": true, "label": "Personal Loan", "hint": "For personal expenses, travel, education or debt consolidation", "icon": "HandCoins", "color": "ficium", "minAmount": 50000, "maxAmount": 2000000, "defaultAmount": 300000, "minTerm": 12, "maxTerm": 84, "defaultTerm": 36, "typicalMaxFinancedPct": 80, "aliases": ["personal", "education", "renovation"], "questions": [{"key": "__amount", "question": "How much do you need?", "subtext": "Loan amount in MUR", "type": "amount"}, {"key": "__term", "question": "Over how many months?", "subtext": "Repayment period", "type": "term"}, {"key": "purpose", "question": "What do you need it for?", "subtext": "Providers see this \u2014 not your name", "type": "text", "placeholder": "e.g. Debt consolidation, home renovation", "required": true}, {"key": "urgency", "question": "How soon do you need it?", "type": "select", "options": ["Within 1 week", "Within 1 month", "1\u20133 months", "No rush"], "required": false}]}'::jsonb),
  ('sme_loan', 10, '{"code": "sme_loan", "productType": "sme_loan", "active": true, "label": "SME Loan", "hint": "Working capital, equipment or growth funding for your business", "icon": "Building2", "color": "violet", "minAmount": 200000, "maxAmount": 10000000, "defaultAmount": 1000000, "minTerm": 12, "maxTerm": 120, "defaultTerm": 60, "typicalMaxFinancedPct": 80, "aliases": [], "questions": [{"key": "__what", "question": "What is the loan for?", "type": "choices", "groups": [{"key": "loan_purpose", "label": "The money is for", "options": ["Working capital", "Equipment", "Expansion", "Property acquisition", "Other"]}, {"key": "business_type", "label": "Your business", "options": ["Sole trader", "SME", "Company / Ltd", "Partnership"]}]}, {"key": "years_operating", "question": "How long have you been operating?", "type": "select", "options": ["Less than 1 year", "1\u20132 years", "3\u20135 years", "5+ years"], "required": true}, {"key": "annual_turnover", "question": "Annual turnover? (MUR)", "subtext": "Most recent financial year", "type": "number", "placeholder": "e.g. 5000000", "required": true}, {"key": "__amount", "question": "What does it cost, and how much do you want to finance?", "subtext": "Change any figure; the others adjust so they always add up", "type": "financing", "costKey": "asset_value", "financeWhen": {"key": "loan_purpose", "values": ["Equipment", "Property acquisition"]}, "costLabel": "Equipment price", "costLabels": {"key": "loan_purpose", "labels": {"Property acquisition": "Property price"}}, "fallbackQuestion": "How much does your business need?"}, {"key": "__term", "question": "Over how many months?", "type": "term"}]}'::jsonb),
  ('mortgage', 20, '{"code": "mortgage", "productType": "mortgage", "active": true, "label": "Home Loan", "hint": "Finance your property purchase or construction", "icon": "Home", "color": "amber", "minAmount": 500000, "maxAmount": 20000000, "defaultAmount": 3000000, "minTerm": 60, "maxTerm": 360, "defaultTerm": 240, "typicalMaxFinancedPct": 80, "aliases": [], "questions": [{"key": "__what", "question": "What do you want to do?", "type": "choices", "groups": [{"key": "purpose", "label": "This loan is for", "options": ["Purchase", "Construction", "Refinance"]}, {"key": "property_type", "label": "Type of property", "options": ["Apartment", "House", "Land + build", "Commercial"]}]}, {"key": "property_location", "question": "Where is the property?", "subtext": "Town or region", "type": "text", "placeholder": "e.g. Flic en Flac, Grand Baie", "required": true}, {"key": "__amount", "question": "What does it cost, and how much do you want to finance?", "subtext": "Change any figure; the others adjust so they always add up", "type": "financing", "costKey": "property_value", "costLabel": "Property price", "costLabels": {"key": "purpose", "labels": {"Refinance": "Current property value", "Construction": "Total cost (land and build)"}}}, {"key": "__term", "question": "Over how many years?", "subtext": "Typical home loans run 15\u201325 years", "type": "term"}]}'::jsonb),
  ('fixed_deposit', 30, '{"code": "fixed_deposit", "productType": "fixed_deposit", "active": true, "label": "Place a Deposit", "hint": "Lock in your savings and let providers compete for your deposit", "icon": "PiggyBank", "color": "emerald", "minAmount": 50000, "maxAmount": 10000000, "defaultAmount": 500000, "minTerm": 3, "maxTerm": 60, "defaultTerm": 12, "typicalMaxFinancedPct": 80, "aliases": ["deposit"], "questions": [{"key": "__amount", "question": "How much do you want to deposit?", "subtext": "Amount in MUR", "type": "amount"}, {"key": "term_preference", "question": "For how long?", "type": "select", "options": ["3 months", "6 months", "12 months", "24 months", "Flexible"], "required": true}, {"key": "currency", "question": "In which currency?", "type": "select", "options": ["MUR", "USD", "EUR", "GBP"], "required": true}, {"key": "withdrawal", "question": "Do you need early access?", "type": "select", "options": ["No \u2014 fixed term", "Notice period acceptable", "Yes \u2014 instant access needed"], "required": true}]}'::jsonb),
  ('investment_account', 40, '{"code": "investment_account", "productType": "investment_account", "active": true, "label": "Grow My Savings", "hint": "Providers pitch their best savings and investment products", "icon": "LineChart", "color": "sky", "minAmount": 100000, "maxAmount": 10000000, "defaultAmount": 500000, "minTerm": 12, "maxTerm": 60, "defaultTerm": 24, "typicalMaxFinancedPct": 80, "aliases": ["savings"], "questions": [{"key": "__amount", "question": "How much do you have to invest?", "subtext": "Initial amount in MUR", "type": "amount"}, {"key": "monthly_contribution", "question": "Monthly top-up? (MUR)", "subtext": "Optional \u2014 enter 0 if lump sum only", "type": "number", "placeholder": "0", "required": false}, {"key": "investment_horizon", "question": "How long is your investment horizon?", "type": "select", "options": ["Less than 1 year", "1\u20133 years", "3\u20135 years", "5\u201310 years", "10+ years"], "required": true}, {"key": "risk_appetite", "question": "What is your risk appetite?", "type": "select", "options": ["Low \u2014 preserve capital", "Medium \u2014 balanced growth", "High \u2014 maximise returns"], "required": true}, {"key": "liquidity", "question": "Can you lock the funds away?", "type": "select", "options": ["Yes \u2014 fully locked", "Partial access needed", "Need full flexibility"], "required": true}]}'::jsonb),
  ('business_loan', 50, '{"code": "business_loan", "productType": "business_loan", "active": true, "label": "Business Loan", "hint": "Corporate credit, expansion or acquisition financing", "icon": "Briefcase", "color": "indigo", "minAmount": 500000, "maxAmount": 50000000, "defaultAmount": 2000000, "minTerm": 12, "maxTerm": 120, "defaultTerm": 60, "typicalMaxFinancedPct": 80, "aliases": ["business"], "questions": [{"key": "__what", "question": "What is the loan for?", "type": "choices", "groups": [{"key": "loan_purpose", "label": "The money is for", "options": ["Working capital", "Equipment", "Expansion", "Property acquisition", "Other"]}, {"key": "business_type", "label": "Your business", "options": ["Sole trader", "SME", "Company / Ltd", "Partnership"]}]}, {"key": "years_operating", "question": "How long have you been operating?", "type": "select", "options": ["Less than 1 year", "1\u20132 years", "3\u20135 years", "5+ years"], "required": true}, {"key": "annual_turnover", "question": "Annual turnover? (MUR)", "subtext": "Most recent financial year", "type": "number", "placeholder": "e.g. 5000000", "required": true}, {"key": "__amount", "question": "What does it cost, and how much do you want to finance?", "subtext": "Change any figure; the others adjust so they always add up", "type": "financing", "costKey": "asset_value", "financeWhen": {"key": "loan_purpose", "values": ["Equipment", "Property acquisition"]}, "costLabel": "Equipment price", "costLabels": {"key": "loan_purpose", "labels": {"Property acquisition": "Property price"}}, "fallbackQuestion": "How much does your business need?"}, {"key": "__term", "question": "Over how many months?", "type": "term"}]}'::jsonb),
  ('credit_card', 60, '{"code": "credit_card", "productType": "credit_card", "active": true, "label": "Credit Card", "hint": "Compare card offers \u2014 cashback, rewards, travel benefits", "icon": "CreditCard", "color": "pink", "minAmount": 10000, "maxAmount": 500000, "defaultAmount": 50000, "minTerm": 12, "maxTerm": 36, "defaultTerm": 12, "typicalMaxFinancedPct": 80, "aliases": ["credit"], "questions": [{"key": "credit_limit", "question": "What credit limit do you want? (MUR)", "subtext": "Desired monthly limit", "type": "number", "placeholder": "e.g. 50000", "required": true}, {"key": "primary_use", "question": "What will you use it for mainly?", "type": "select", "options": ["Everyday spend", "Travel", "Business expenses", "Online shopping"], "required": true}, {"key": "existing_cards", "question": "Do you have existing credit cards?", "type": "select", "options": ["No cards", "1 card", "2 cards", "3 or more"], "required": false}]}'::jsonb),
  ('leasing', 70, '{"code": "leasing", "productType": "leasing", "active": true, "label": "Vehicle Loan", "hint": "Car or commercial vehicle \u2014 providers compete on rates", "icon": "Car", "color": "orange", "minAmount": 100000, "maxAmount": 5000000, "defaultAmount": 500000, "minTerm": 12, "maxTerm": 60, "defaultTerm": 36, "typicalMaxFinancedPct": 80, "aliases": ["vehicle"], "questions": [{"key": "__what", "question": "What do you want to finance?", "type": "choices", "groups": [{"key": "vehicle_type", "label": "Type of vehicle", "options": ["Car", "Motorcycle", "Van / pickup", "Commercial vehicle"]}, {"key": "vehicle_condition", "label": "New or used", "options": ["New", "Used"]}]}, {"key": "__amount", "question": "What does it cost, and how much do you want to finance?", "subtext": "Change any figure; the others adjust so they always add up", "type": "financing", "costKey": "vehicle_value", "costLabel": "Vehicle price"}, {"key": "__term", "question": "Over how many months?", "type": "term"}]}'::jsonb),
  ('overdraft', 80, '{"code": "overdraft", "productType": "overdraft", "active": true, "label": "Overdraft", "hint": "Flexible revolving credit for short-term needs", "icon": "Banknote", "color": "red", "minAmount": 20000, "maxAmount": 2000000, "defaultAmount": 100000, "minTerm": 6, "maxTerm": 24, "defaultTerm": 12, "typicalMaxFinancedPct": 80, "aliases": [], "questions": [{"key": "__amount", "question": "How much overdraft do you need?", "subtext": "Credit limit in MUR", "type": "amount"}, {"key": "__term", "question": "For how long?", "type": "term"}, {"key": "purpose", "question": "What is it for?", "type": "select", "options": ["Day-to-day cash flow", "Business expenses", "Emergency buffer", "Other"], "required": true}]}'::jsonb),
  ('equities', 90, '{"code": "equities", "productType": "equities", "active": true, "label": "Listed Shares", "hint": "Invest in SEM-listed companies \u2014 institutions compete on fees and access", "icon": "TrendingUp", "color": "teal", "minAmount": 25000, "maxAmount": 10000000, "defaultAmount": 100000, "minTerm": 6, "maxTerm": 120, "defaultTerm": 12, "typicalMaxFinancedPct": 80, "aliases": ["shares"], "questions": [{"key": "__amount", "question": "How much do you want to invest in shares?", "subtext": "Initial amount in MUR", "type": "amount"}, {"key": "market_focus", "question": "Which markets interest you?", "type": "select", "options": ["SEM (Mauritius)", "Pan-Africa", "Global", "Mixed"], "required": true}, {"key": "investment_style", "question": "What''s your investment style?", "type": "select", "options": ["Buy and hold long-term", "Active trading", "Dividend income", "Growth"], "required": true}, {"key": "risk_appetite", "question": "What is your risk appetite?", "type": "select", "options": ["Low \u2014 blue-chip only", "Medium \u2014 balanced portfolio", "High \u2014 growth stocks"], "required": true}, {"key": "investment_horizon", "question": "What is your investment horizon?", "type": "select", "options": ["Under 1 year", "1\u20133 years", "3\u20135 years", "5\u201310 years", "10+ years"], "required": true}, {"key": "sector_preference", "question": "Any sector preference?", "subtext": "Optional", "type": "text", "placeholder": "e.g. Banking, tourism, technology", "required": false}]}'::jsonb),
  ('unit_trust', 100, '{"code": "unit_trust", "productType": "unit_trust", "active": true, "label": "Unit Trusts", "hint": "FSC-regulated collective investment schemes \u2014 diversified portfolios", "icon": "Layers", "color": "cyan", "minAmount": 10000, "maxAmount": 10000000, "defaultAmount": 100000, "minTerm": 12, "maxTerm": 120, "defaultTerm": 36, "typicalMaxFinancedPct": 80, "aliases": ["funds"], "questions": [{"key": "__amount", "question": "How much do you want to invest?", "subtext": "Initial lump sum in MUR", "type": "amount"}, {"key": "monthly_contribution", "question": "Monthly top-up? (MUR)", "subtext": "Optional \u2014 enter 0 for lump sum only", "type": "number", "placeholder": "0", "required": false}, {"key": "fund_type", "question": "What type of fund?", "type": "select", "options": ["Equity fund", "Bond fund", "Balanced fund", "Money market", "No preference"], "required": true}, {"key": "risk_appetite", "question": "What is your risk appetite?", "type": "select", "options": ["Low \u2014 capital preservation", "Medium \u2014 balanced growth", "High \u2014 maximum returns"], "required": true}, {"key": "investment_horizon", "question": "How long can you stay invested?", "type": "select", "options": ["1\u20132 years", "3\u20135 years", "5\u201310 years", "10+ years"], "required": true}, {"key": "distribution", "question": "How do you want returns paid?", "type": "select", "options": ["Reinvested (accumulation)", "Paid out regularly (income)"], "required": true}]}'::jsonb),
  ('savings_plan', 110, '{"code": "savings_plan", "productType": "savings_plan", "active": true, "label": "Monthly Plan", "hint": "Systematic monthly investment \u2014 set a target and let providers compete", "icon": "CalendarDays", "color": "green", "minAmount": 2000, "maxAmount": 200000, "defaultAmount": 5000, "minTerm": 12, "maxTerm": 120, "defaultTerm": 36, "typicalMaxFinancedPct": 80, "aliases": ["monthly"], "questions": [{"key": "__amount", "question": "How much can you save each month?", "subtext": "Monthly contribution in MUR", "type": "amount"}, {"key": "target_amount", "question": "What is your savings target? (MUR)", "subtext": "Your goal amount", "type": "number", "placeholder": "e.g. 1000000", "required": true}, {"key": "target_years", "question": "When do you want to reach your target?", "type": "select", "options": ["1\u20132 years", "3\u20135 years", "5\u201310 years", "10\u201315 years", "15+ years"], "required": true}, {"key": "objective", "question": "What are you saving for?", "type": "select", "options": ["Retirement", "Children''s education", "Buy property", "Emergency fund", "Wealth building", "Other"], "required": true}, {"key": "flexibility", "question": "Do you need to be able to pause or withdraw?", "type": "select", "options": ["Yes \u2014 need flexibility", "No \u2014 I can commit monthly", "Partial flexibility"], "required": true}]}'::jsonb),
  ('government_bonds', 120, '{"code": "government_bonds", "productType": "government_bonds", "active": true, "label": "Gov Bonds", "hint": "Treasury bills and government securities \u2014 capital-protected returns", "icon": "Landmark", "color": "lime", "minAmount": 50000, "maxAmount": 20000000, "defaultAmount": 250000, "minTerm": 3, "maxTerm": 120, "defaultTerm": 24, "typicalMaxFinancedPct": 80, "aliases": ["bonds"], "questions": [{"key": "__amount", "question": "How much do you want to invest in bonds?", "subtext": "Amount in MUR", "type": "amount"}, {"key": "maturity", "question": "What maturity do you prefer?", "type": "select", "options": ["Short-term (under 2 years)", "Medium-term (2\u20137 years)", "Long-term (7+ years)", "No preference"], "required": true}, {"key": "income_preference", "question": "How do you want income paid?", "type": "select", "options": ["Regular coupon payments", "Zero-coupon (lump sum at maturity)", "No preference"], "required": true}, {"key": "currency", "question": "In which currency?", "type": "select", "options": ["MUR", "USD", "EUR", "GBP", "Mixed"], "required": true}, {"key": "rollover", "question": "At maturity, would you reinvest?", "type": "select", "options": ["Yes \u2014 auto-reinvest", "No \u2014 return funds", "Undecided"], "required": false}]}'::jsonb),
  ('offshore_investment', 130, '{"code": "offshore_investment", "productType": "offshore_investment", "active": true, "label": "Offshore", "hint": "International exposure through Mauritius''s global financial centre", "icon": "Globe", "color": "sky", "minAmount": 50000, "maxAmount": 50000000, "defaultAmount": 500000, "minTerm": 12, "maxTerm": 120, "defaultTerm": 36, "typicalMaxFinancedPct": 80, "aliases": ["offshore"], "questions": [{"key": "__amount", "question": "How much do you want to invest offshore?", "subtext": "Amount in MUR equivalent", "type": "amount"}, {"key": "currency", "question": "Preferred currency?", "type": "select", "options": ["USD", "EUR", "GBP", "Mixed / No preference"], "required": true}, {"key": "geography", "question": "Which regions interest you?", "type": "select", "options": ["Africa", "Europe", "USA / North America", "Asia-Pacific", "Emerging markets", "Global diversified"], "required": true}, {"key": "asset_class", "question": "What asset class?", "type": "select", "options": ["Equities", "Bonds", "Multi-asset fund", "Real estate", "Private equity", "No preference"], "required": true}, {"key": "risk_appetite", "question": "What is your risk appetite?", "type": "select", "options": ["Low \u2014 capital preservation", "Medium \u2014 balanced", "High \u2014 growth"], "required": true}, {"key": "investment_horizon", "question": "What is your investment horizon?", "type": "select", "options": ["1\u20133 years", "3\u20135 years", "5\u201310 years", "10+ years"], "required": true}]}'::jsonb);
INSERT INTO catalog.quiz (id, doc) VALUES ('global', '{"enabled": true, "questions": [{"key": "horizon", "question": "How long can you leave this money invested?", "subtext": "Your investment horizon", "options": [{"label": "Under 1 year", "score": 1}, {"label": "1\u20135 years", "score": 2}, {"label": "5+ years", "score": 3}]}, {"key": "risk_tolerance", "question": "If your investment dropped 15% in a year, what would you do?", "subtext": "There''s no wrong answer \u2014 this just shapes what we show you", "options": [{"label": "Move it somewhere safer", "score": 1}, {"label": "Wait it out", "score": 2}, {"label": "See it as a buying opportunity", "score": 3}]}, {"key": "liquidity", "question": "Do you need to be able to access these funds quickly?", "subtext": "Liquidity need", "options": [{"label": "Yes \u2014 I may need it any time", "score": 1}, {"label": "Occasionally, with some notice", "score": 2}, {"label": "No \u2014 this is money I can lock away", "score": 3}]}], "buckets": [{"key": "preservation", "label": "Capital Preservation", "blurb": "You''d rather protect what you have than chase higher returns.", "upToScore": 4, "products": ["fixed_deposit", "government_bonds"]}, {"key": "balanced", "label": "Balanced", "blurb": "You''re comfortable with some ups and downs for better long-term growth.", "upToScore": 6, "products": ["unit_trust", "investment_account"]}, {"key": "growth", "label": "Growth", "blurb": "You''re investing for the long run and can ride out volatility.", "upToScore": null, "products": ["equities", "offshore_investment"]}]}'::jsonb);
SELECT catalog._check_product(doc) FROM catalog.product;
SELECT catalog._check_all();

-- ---------------------------------------------------------------- grants
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA catalog FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  api.catalog_view(), api.catalog_save_product(text, jsonb, bigint, text),
  api.catalog_change_request(text, jsonb, bigint, text), api.catalog_change_approve(uuid, bigint, text),
  api.catalog_change_reject(uuid, bigint, text), api.catalog_change_withdraw(uuid, bigint),
  api.catalog_delete_product(text, bigint, text), api.catalog_reorder(text[], text),
  api.catalog_save_quiz(jsonb, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  api.catalog_view(), api.catalog_save_product(text, jsonb, bigint, text),
  api.catalog_change_request(text, jsonb, bigint, text), api.catalog_change_approve(uuid, bigint, text),
  api.catalog_change_reject(uuid, bigint, text), api.catalog_change_withdraw(uuid, bigint),
  api.catalog_delete_product(text, bigint, text), api.catalog_reorder(text[], text),
  api.catalog_save_quiz(jsonb, bigint, text)
  TO app_admin_api;
GRANT USAGE ON SCHEMA catalog TO app_admin_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA catalog TO app_admin_readonly;
