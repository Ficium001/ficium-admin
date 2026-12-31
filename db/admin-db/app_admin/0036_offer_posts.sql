-- 0036_offer_posts.sql — the Offers tab shows what Ficium posts, not a bank's advert (KJ, 31 Dec 2026).
-- A post opens a product. It has a category, is shown for a number of days, and names no bank and no rate: the client asks,
-- and every bank with that product can answer. App migration 20270112090000_offer_posts adds the topic offers.published and
-- must run first.
--
-- Four-eyes, as for common questions (0033): a second admin approves (offer.approve), never whoever asked or last edited it.
-- The days start with the approval, or later on the day chosen. Editing changes the draft only: clients keep the approved one
-- until the new one is approved, and its days go on from where they started. Taking one off is immediate, with a reason, and
-- so are categories, which only sort the tab.
-- A country's categories and posts go out as one versioned document. An ended post stays in it for 30 days, so the app still
-- knows where a request begun from it came from.
--
-- The banks' adverts end here: what was listed is withdrawn and their functions go. offers.offer stays as a record. From now
-- until the new site is up, the Offers page of the old one can't load.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

-- ── The banks' adverts ──────────────────────────────────────────────────────
DO $do$
DECLARE old offers.offer; o offers.offer;
BEGIN
  FOR old IN SELECT * FROM offers.offer WHERE listed LOOP
    UPDATE offers.offer SET status = 'withdrawn', withdrawn_at = clock_timestamp(), listed = false, listed_version = NULL, version = version + 1
     WHERE id = old.id RETURNING * INTO o;
    PERFORM outbox.enqueue('offer.listing_removed', 'offer', o.id::text, o.version, jsonb_build_object('id', o.id),
      audit.record('offer.withdrawn', 'offer', o.id::text, 'The Offers tab no longer shows a bank''s advert (migration 0036)', to_jsonb(old), to_jsonb(o)));
  END LOOP;
END $do$;
DROP FUNCTION api.offer_list(text, uuid, integer), api.offer_get(uuid), api.offer_save(uuid, jsonb, bigint), api.offer_approve(uuid, bigint, text),
  api.offer_publish(uuid, bigint), api.offer_reverify(uuid, timestamptz, bigint, text), api.offer_withdraw(uuid, bigint, text),
  api.offer_view_list(integer), api.offer_view(uuid), api.offer_history(uuid, integer), api.offer_changes(uuid),
  offers._view(offers.offer), offers._diff(jsonb, jsonb), offers._fields(), offers._lock(uuid, bigint), offers._listing(offers.offer),
  offers._assert_publishable(offers.offer), offers._category_matches(text, text);
COMMENT ON TABLE offers.offer IS 'Banks'' adverts, shown in the app until January 2027. A record: nothing writes or reads it now.';

-- ── Categories and posts ────────────────────────────────────────────────────
CREATE TABLE offers.category (
  code  text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  label text NOT NULL CHECK (label = btrim(label) AND length(label) BETWEEN 2 AND 24),
  sort  integer NOT NULL
);
CREATE UNIQUE INDEX category_label_idx ON offers.category (lower(label));
COMMENT ON TABLE offers.category IS 'What clients filter the Offers tab by. The same in every country.';
INSERT INTO offers.category (code, label, sort) VALUES
  ('home', 'Home', 10), ('vehicle', 'Vehicle', 20), ('personal', 'Personal', 30), ('education', 'Education', 40), ('savings', 'Savings', 50), ('investments', 'Investments', 60);

CREATE TABLE offers.post (
  id            uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  country       text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  category      text NOT NULL REFERENCES offers.category (code),
  product       text NOT NULL,                           -- catalog.product, checked by offers._check_post
  title         text NOT NULL CHECK (length(title) BETWEEN 2 AND 60 AND title !~ '%'),
  text          text NOT NULL CHECK (length(text) BETWEEN 10 AND 400 AND text !~ '%'),
  image         text CHECK (image ~ '^https://media(-[a-z]+)?\.ficium\.net/offers/'),
  video         text CHECK (video ~ '^https://media(-[a-z]+)?\.ficium\.net/offers/[0-9a-f-]+\.mp4$'),
  alt           text CHECK (length(alt) BETWEEN 5 AND 200),        -- what the image or the video shows
  amount        bigint,                                  -- a loan's example, to see whose pay it fits
  term          integer,                                 -- in months
  days          integer NOT NULL CHECK (days BETWEEN 1 AND 90),
  starts_at     timestamptz,                             -- NULL: when it is approved
  shown         jsonb,                                   -- as approved, with from and until; NULL: clients never saw it
  waiting_by    uuid REFERENCES iam.admin_user (id),     -- who asked to show the draft above
  waiting_since timestamptz,
  note          text CHECK (length(note) <= 2000),       -- why it was last rejected
  version       bigint NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by    uuid NOT NULL REFERENCES iam.admin_user (id),   -- who last changed the draft
  CONSTRAINT post_image_described CHECK ((image IS NULL) = (alt IS NULL)),
  CONSTRAINT post_video_has_image CHECK (video IS NULL OR image IS NOT NULL),   -- shown until it plays
  CHECK ((amount IS NULL) = (term IS NULL)),
  CHECK ((waiting_by IS NULL) = (waiting_since IS NULL))
);
COMMENT ON TABLE offers.post IS 'What the Offers tab of the borrower app shows. shown is what clients see, approved by a second admin; the other columns are the draft.';
CREATE INDEX post_country_idx ON offers.post (country);
CREATE INDEX post_category_idx ON offers.post (category);
CREATE INDEX post_waiting_by_idx ON offers.post (waiting_by) WHERE waiting_by IS NOT NULL;
CREATE INDEX post_updated_by_idx ON offers.post (updated_by);
CREATE TABLE offers.post_state (country text PRIMARY KEY, version bigint NOT NULL);
COMMENT ON TABLE offers.post_state IS 'Version of the document last sent to the borrower app, for each country.';

CREATE FUNCTION offers._draft(p offers.post) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('category', p.category, 'product', p.product, 'title', p.title, 'text', p.text, 'image', p.image, 'video', p.video, 'alt', p.alt,
    'amount', p.amount, 'term', p.term, 'days', p.days, 'starts_at', p.starts_at))
$$;

/** Clients see it now, or will when it starts. */
CREATE FUNCTION offers._on(p offers.post) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$ SELECT coalesce((p.shown->>'until')::timestamptz > clock_timestamp(), false) $$;

/** In the document: on show, still to start, or ended in the last 30 days. */
CREATE FUNCTION offers._kept(p offers.post) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$ SELECT coalesce((p.shown->>'until')::timestamptz > clock_timestamp() - interval '30 days', false) $$;

CREATE FUNCTION offers._publish_posts(p_country text, p_event uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO offers.post_state AS s (country, version) VALUES (p_country, 1)
  ON CONFLICT (country) DO UPDATE SET version = s.version + 1 RETURNING version INTO v;
  PERFORM outbox.enqueue('offers.published', 'offers', p_country, v, jsonb_build_object('country', p_country, 'version', v,
    'categories', (SELECT jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label) ORDER BY c.sort, c.code) FROM offers.category c),
    'posts', coalesce((SELECT jsonb_agg(p.shown - '{days,starts_at}'::text[] || jsonb_build_object('id', p.id) ORDER BY p.id) FROM offers.post p
                        WHERE p.country = p_country AND offers._kept(p)), '[]')), p_event);
END $$;

/** The row, locked, as the admin last saw it. */
CREATE FUNCTION offers._lock_post(p_id uuid, p_version bigint) RETURNS offers.post
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE p offers.post;
BEGIN
  SELECT * INTO p FROM offers.post WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'this offer no longer exists' USING ERRCODE = 'P0002'; END IF;
  IF p.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'this offer changed since you opened it' USING ERRCODE = '40001'; END IF;
  RETURN p;
END $$;

/** Against the product as it is now: on offer, and a loan's example within its limits. */
CREATE FUNCTION offers._check_post(p offers.post) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE d jsonb := (SELECT doc FROM catalog.product WHERE code = p.product);
        v_loan boolean := d->>'productType' IN ('personal_loan', 'mortgage', 'leasing', 'sme_loan', 'business_loan');
BEGIN
  IF NOT coalesce((d->>'active')::boolean, false) THEN
    RAISE EXCEPTION '% is not offered to clients: choose another product, or switch it on in Products first', coalesce(d->>'label', 'this product') USING ERRCODE = '22023';
  END IF;
  IF p.amount IS NOT NULL AND NOT v_loan THEN RAISE EXCEPTION 'only a loan has an example' USING ERRCODE = '22023'; END IF;
  IF v_loan AND (p.amount IS NULL OR p.amount NOT BETWEEN (d->>'minAmount')::numeric AND (d->>'maxAmount')::numeric
                 OR p.term NOT BETWEEN (d->>'minTerm')::int AND (d->>'maxTerm')::int) THEN
    RAISE EXCEPTION 'the example of % must be from % to %, over % to % months', d->>'label', to_char((d->>'minAmount')::numeric, 'FM999,999,999,999'),
      to_char((d->>'maxAmount')::numeric, 'FM999,999,999,999'), d->>'minTerm', d->>'maxTerm' USING ERRCODE = '22023';
  END IF;
  IF p.starts_at > clock_timestamp() + interval '1 year' THEN RAISE EXCEPTION 'it can start up to a year from now' USING ERRCODE = '22023'; END IF;
END $$;

DELETE FROM iam.role_permission WHERE permission_code IN ('offer.publish', 'offer.withdraw');
DELETE FROM iam.permission WHERE code IN ('offer.publish', 'offer.withdraw');
UPDATE iam.permission SET description = CASE code
  WHEN 'offer.read' THEN 'View what the Offers tab of the app shows'
  WHEN 'offer.edit' THEN 'Write offers and their categories, ask for them to be shown, and take them off'
  ELSE 'Approve offers (never one you asked for or last edited), and take them off' END
 WHERE code IN ('offer.read', 'offer.edit', 'offer.approve');

CREATE FUNCTION api.offer_posts_view() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('offer.read');
BEGIN
  RETURN jsonb_build_object(
    'actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'offer.edit'), 'approve', iam.has_permission(me, 'offer.approve')),
    'categories', (SELECT jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label,
        'used', (SELECT count(*) FROM offers.post p WHERE c.code IN (p.category, p.shown->>'category'))) ORDER BY c.sort, c.code) FROM offers.category c),
    'products', (SELECT jsonb_agg((SELECT jsonb_object_agg(k, v) FROM jsonb_each(c.doc) e(k, v) WHERE k = ANY ('{code,label,productType,active,minAmount,maxAmount,defaultAmount,minTerm,maxTerm,defaultTerm,exampleRatePct,maxPaySharePct}'))
        ORDER BY c.sort, c.code) FROM catalog.product c),
    'posts', coalesce((SELECT jsonb_agg(offers._draft(p) || jsonb_build_object(
        'id', p.id, 'country', p.country, 'shown', p.shown, 'version', p.version, 'note', p.note,
        'waiting_by', iam._email(p.waiting_by), 'waiting_since', p.waiting_since,
        'mine', coalesce(p.waiting_by = me, false), 'edited_by_me', p.updated_by = me,
        'updated_at', p.updated_at, 'updated_by', iam._email(p.updated_by)) ORDER BY p.updated_at DESC, p.id) FROM offers.post p), '[]'),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.chain_pos, 'at', e.occurred_at, 'action', e.action, 'post', coalesce(e.after, e.before),
        'actor', coalesce(iam._email(e.actor_id), 'system'), 'reason', e.reason) ORDER BY e.chain_pos DESC)
      FROM (SELECT * FROM audit.event WHERE action LIKE 'offer\_%' ORDER BY chain_pos DESC LIMIT 200) e), '[]'));
END $$;

/** A new one (no id), or a new draft of one. p_ask: a second admin is asked to show it; without, a request that was waiting is taken back. */
CREATE FUNCTION api.offer_post_save(p_id uuid, p_version bigint, p_post jsonb, p_ask boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('offer.edit'); old offers.post; p offers.post; v_changed boolean;
BEGIN
  IF p_id IS NOT NULL THEN old := offers._lock_post(p_id, p_version); p := old; END IF;
  p.category := p_post->>'category'; p.product := p_post->>'product'; p.title := btrim(p_post->>'title'); p.text := btrim(p_post->>'text');
  p.image := nullif(p_post->>'image', ''); p.video := nullif(p_post->>'video', ''); p.alt := nullif(btrim(p_post->>'alt'), ''); p.amount := p_post->>'amount'; p.term := p_post->>'term';
  p.days := p_post->>'days'; p.starts_at := p_post->>'starts_at';
  PERFORM offers._check_post(p);
  v_changed := p_id IS NULL OR offers._draft(p) <> offers._draft(old);
  IF p_ask AND NOT v_changed AND offers._on(old) AND offers._draft(old) = old.shown - '{from,until}'::text[] THEN
    RAISE EXCEPTION 'clients already see this' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO offers.post (country, category, product, title, text, image, video, alt, amount, term, days, starts_at, waiting_by, waiting_since, updated_by)
    VALUES (p_post->>'country', p.category, p.product, p.title, p.text, p.image, p.video, p.alt, p.amount, p.term, p.days, p.starts_at,
            CASE WHEN p_ask THEN a END, CASE WHEN p_ask THEN clock_timestamp() END, a) RETURNING * INTO p;
  ELSE
    UPDATE offers.post x SET category = p.category, product = p.product, title = p.title, text = p.text, image = p.image, video = p.video, alt = p.alt, amount = p.amount, term = p.term,
           days = p.days, starts_at = p.starts_at, waiting_by = CASE WHEN p_ask THEN a END, waiting_since = CASE WHEN p_ask THEN clock_timestamp() END, note = NULL,
           updated_by = CASE WHEN v_changed THEN a ELSE x.updated_by END, updated_at = CASE WHEN v_changed THEN clock_timestamp() ELSE x.updated_at END, version = x.version + 1
     WHERE x.id = p_id RETURNING * INTO p;
  END IF;
  PERFORM audit.record(CASE WHEN p_ask THEN 'offer_post.asked' ELSE 'offer_post.saved' END, 'offer_post', p.id::text, NULL,
                       CASE WHEN p_id IS NOT NULL THEN offers._draft(old) END, offers._draft(p));
  RETURN p.id;
END $$;

CREATE FUNCTION api.offer_post_decide(p_id uuid, p_version bigint, p_op text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require(CASE WHEN p_op = 'withdraw' THEN 'offer.edit' ELSE 'offer.approve' END); p offers.post; ev uuid;
        v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_from timestamptz; v_until timestamptz;
BEGIN
  IF p_op IS NULL OR p_op NOT IN ('approve', 'reject', 'withdraw') THEN RAISE EXCEPTION 'unknown decision' USING ERRCODE = '22023'; END IF;
  IF p_op = 'reject' THEN v_note := util.require_reason(p_note); END IF;
  IF length(v_note) > 2000 THEN RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023'; END IF;
  p := offers._lock_post(p_id, p_version);
  IF p.waiting_by IS NULL THEN RAISE EXCEPTION 'nobody is asking to show this offer' USING ERRCODE = '22023'; END IF;
  IF p_op = 'withdraw' THEN
    IF p.waiting_by <> a THEN RAISE EXCEPTION 'only the person who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  ELSIF p.waiting_by = a OR p.updated_by = a THEN
    RAISE EXCEPTION 'four-eyes: you asked for this or wrote it, so another admin decides' USING ERRCODE = '42501';
  END IF;
  IF p_op = 'approve' THEN
    PERFORM offers._check_post(p);
    -- The app takes a document of up to 256 KB.
    IF (SELECT count(*) FROM offers.post x WHERE x.country = p.country AND x.id <> p.id AND offers._kept(x)) >= 100 THEN
      RAISE EXCEPTION 'there can be up to 100 offers, with those that ended in the last 30 days: delete some of these first' USING ERRCODE = '22023';
    END IF;
    -- One that clients see now goes on from where it started.
    v_from := CASE WHEN offers._on(p) AND (p.shown->>'from')::timestamptz <= clock_timestamp() THEN (p.shown->>'from')::timestamptz ELSE greatest(clock_timestamp(), p.starts_at) END;
    v_until := v_from + p.days * interval '1 day';
    IF v_until <= clock_timestamp() THEN RAISE EXCEPTION 'it has been shown for more than % days already: take it off instead, or give it more days', p.days USING ERRCODE = '22023'; END IF;
  END IF;
  UPDATE offers.post SET waiting_by = NULL, waiting_since = NULL, version = version + 1, note = CASE WHEN p_op = 'reject' THEN v_note END,
         shown = CASE WHEN p_op = 'approve' THEN offers._draft(p) || jsonb_build_object('from', v_from, 'until', v_until) ELSE shown END WHERE id = p.id;
  ev := audit.record('offer_post.' || CASE p_op WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END, 'offer_post', p.id::text, v_note, p.shown,
                     offers._draft(p) || jsonb_strip_nulls(jsonb_build_object('from', v_from, 'until', v_until, 'requested_by', iam._email(p.waiting_by))));
  IF p_op = 'approve' THEN PERFORM offers._publish_posts(p.country, ev); END IF;
END $$;

/** Takes one away from clients at once: whoever may write or approve one can. The draft stays. */
CREATE FUNCTION api.offer_post_stop(p_id uuid, p_version bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require(CASE WHEN iam.has_permission(iam.current_admin(), 'offer.approve') THEN 'offer.approve' ELSE 'offer.edit' END);
        r text := util.require_reason(p_reason); p offers.post := offers._lock_post(p_id, p_version);
BEGIN
  IF NOT offers._on(p) THEN RAISE EXCEPTION 'clients do not see this offer' USING ERRCODE = '22023'; END IF;
  -- One that hasn't started was never seen. One that has ends now, and its requests still count.
  UPDATE offers.post SET shown = CASE WHEN (shown->>'from')::timestamptz < clock_timestamp() THEN shown || jsonb_build_object('until', clock_timestamp()) END, version = version + 1
   WHERE id = p.id;
  PERFORM offers._publish_posts(p.country, audit.record('offer_post.stopped', 'offer_post', p.id::text, r, p.shown, NULL));
END $$;

CREATE FUNCTION api.offer_post_delete(p_id uuid, p_version bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('offer.edit'); p offers.post := offers._lock_post(p_id, p_version);
BEGIN
  IF offers._on(p) THEN RAISE EXCEPTION 'clients see this offer: take it off first' USING ERRCODE = '22023'; END IF;
  DELETE FROM offers.post WHERE id = p.id;
  PERFORM audit.record('offer_post.deleted', 'offer_post', p.id::text, NULL, offers._draft(p), NULL);
END $$;

/** After a change of the categories: every country that has a document gets a new one. */
CREATE FUNCTION offers._categories_changed(p_event uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog AS $$ SELECT offers._publish_posts(country, p_event) FROM offers.post_state ORDER BY country $$;

/** A new category (no code), or a new name for one. */
CREATE FUNCTION api.offer_category_save(p_code text, p_label text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('offer.edit'); v_label text := btrim(p_label); v_was text; v_code text := p_code;
BEGIN
  PERFORM 1 FROM offers.category ORDER BY code FOR UPDATE;
  IF length(coalesce(v_label, '')) NOT BETWEEN 2 AND 24 THEN RAISE EXCEPTION 'the name of a category has 2 to 24 characters' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM offers.category WHERE lower(label) = lower(v_label) AND code IS DISTINCT FROM p_code) THEN
    RAISE EXCEPTION 'there is already a category called %', v_label USING ERRCODE = '22023';
  END IF;
  IF p_code IS NULL THEN
    IF (SELECT count(*) FROM offers.category) >= 12 THEN RAISE EXCEPTION 'there can be up to 12 categories' USING ERRCODE = '22023'; END IF;
    v_code := 'c' || substr(md5(gen_random_uuid()::text), 1, 12);   -- never shown, and stays the same when the name changes
    INSERT INTO offers.category (code, label, sort) VALUES (v_code, v_label, (SELECT coalesce(max(sort), 0) + 10 FROM offers.category));
  ELSE
    SELECT label INTO v_was FROM offers.category WHERE code = p_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'this category no longer exists' USING ERRCODE = 'P0002'; END IF;
    UPDATE offers.category SET label = v_label WHERE code = p_code;
  END IF;
  PERFORM offers._categories_changed(audit.record('offer_category.saved', 'offer_category', v_code, NULL,
    CASE WHEN v_was IS NOT NULL THEN jsonb_build_object('label', v_was) END, jsonb_build_object('label', v_label)));
END $$;

/** The order clients see: every category, once. */
CREATE FUNCTION api.offer_category_order(p_codes text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('offer.edit');
BEGIN
  PERFORM 1 FROM offers.category ORDER BY code FOR UPDATE;
  IF (SELECT array_agg(code ORDER BY code) FROM offers.category) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_codes) x) THEN
    RAISE EXCEPTION 'the categories changed since you opened them' USING ERRCODE = '40001';
  END IF;
  UPDATE offers.category c SET sort = o.n * 10 FROM unnest(p_codes) WITH ORDINALITY o(code, n) WHERE c.code = o.code;
  PERFORM offers._categories_changed(audit.record('offer_category.ordered', 'offer_category', 'all', NULL, NULL, NULL));
END $$;

CREATE FUNCTION api.offer_category_delete(p_code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('offer.edit'); v_label text;
BEGIN
  SELECT label INTO v_label FROM offers.category WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'this category no longer exists' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM offers.post WHERE p_code IN (category, shown->>'category')) THEN
    RAISE EXCEPTION '% still has offers: move or delete them first', v_label USING ERRCODE = '22023';
  END IF;
  DELETE FROM offers.category WHERE code = p_code;
  PERFORM offers._categories_changed(audit.record('offer_category.deleted', 'offer_category', p_code, NULL, jsonb_build_object('label', v_label), NULL));
END $$;

-- ── Rights ──────────────────────────────────────────────────────────────────
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA offers FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION api.offer_posts_view(), api.offer_post_save(uuid, bigint, jsonb, boolean), api.offer_post_decide(uuid, bigint, text, text),
  api.offer_post_stop(uuid, bigint, text), api.offer_post_delete(uuid, bigint), api.offer_category_save(text, text), api.offer_category_order(text[]),
  api.offer_category_delete(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.offer_posts_view(), api.offer_post_save(uuid, bigint, jsonb, boolean), api.offer_post_decide(uuid, bigint, text, text),
  api.offer_post_stop(uuid, bigint, text), api.offer_post_delete(uuid, bigint), api.offer_category_save(text, text), api.offer_category_order(text[]),
  api.offer_category_delete(text) TO app_admin_api;
GRANT SELECT ON offers.category, offers.post, offers.post_state TO app_admin_readonly;
