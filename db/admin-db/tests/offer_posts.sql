-- Exercises 0035_pay_share and 0036_offer_posts: drafts, asking, a second admin approves, the days a post is shown, taking one off, categories, and who may do what.
--
-- Run against a SCRATCH app_admin database only (it creates admins). From db/admin-db:
--   psql postgres://<operator>@localhost/app_admin -X -q -t -v db=app_admin -f tests/offer_posts.sql
-- Every line of output is "t" or "ok   refused: ..."; any error stops the run.
\set ON_ERROR_STOP 1
\set QUIET 1
SELECT :'db' || '_owner' AS owner_role, :'db' || '_api' AS api_role \gset
SET ROLE :owner_role;
SELECT iam.bootstrap_super_admin('kj@ficium.net', 'KJ') AS kj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('pj@ficium.net', 'PJ') RETURNING id AS pj \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('co@ficium.net', 'CO') RETURNING id AS co \gset
INSERT INTO iam.admin_user (email, display_name) VALUES ('ro@ficium.net', 'RO') RETURNING id AS ro \gset
INSERT INTO iam.user_role (user_id, role_code) VALUES (:'pj', 'super_admin'), (:'co', 'compliance'), (:'ro', 'read_only');
RESET ROLE;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'EXPECTED FAILURE but succeeded: %', p_sql;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'EXPECTED FAILURE%' THEN RAISE; END IF;
  IF SQLERRM NOT ILIKE '%' || p_like || '%' THEN RAISE EXCEPTION 'wrong error for %: %', p_sql, SQLERRM; END IF;
  RETURN 'ok   refused: ' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.yes(b boolean) RETURNS text LANGUAGE plpgsql AS $$ BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'not true'; END IF; RETURN 't'; END $$;
CREATE FUNCTION pg_temp.who(p text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.yes(api.begin_session('sub-' || p, p || '@ficium.net', 'r', NULL, 't') IS NOT NULL) $$;
-- A post by the start of its title, as the page has it. And the document last sent to the app.
CREATE FUNCTION pg_temp.p(t text) RETURNS jsonb LANGUAGE sql AS $$ SELECT x FROM jsonb_array_elements(api.offer_posts_view()->'posts') x WHERE x->>'title' LIKE t || '%' $$;
CREATE FUNCTION pg_temp.sent() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT payload FROM outbox.event WHERE topic = 'offers.published' ORDER BY aggregate_version DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.car(p_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"country": "MU", "category": "vehicle", "product": "leasing", "title": "A car, new or used",
  "text": "Say which car and what you can put down.", "amount": 800000, "term": 60, "days": 14}'::jsonb || p_more $$;
CREATE FUNCTION pg_temp.save(t text, p_post jsonb, p_ask boolean DEFAULT false) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.yes(api.offer_post_save((pg_temp.p(t)->>'id')::uuid, (pg_temp.p(t)->>'version')::bigint, p_post, p_ask) IS NOT NULL) $$;
CREATE FUNCTION pg_temp.decide(t text, p_op text, p_note text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.yes(api.offer_post_decide((pg_temp.p(t)->>'id')::uuid, (pg_temp.p(t)->>'version')::bigint, p_op, p_note)::text = '') $$;
CREATE FUNCTION pg_temp.no(t text, p_op text, p_like text, p_note text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.expect_error(format('SELECT api.offer_post_decide(%L, %L, %L, %L)', pg_temp.p(t)->>'id', pg_temp.p(t)->>'version', p_op, p_note), p_like) $$;
CREATE FUNCTION pg_temp.refused(p_more jsonb, p_like text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.expect_error(format('SELECT api.offer_post_save(NULL, NULL, %L, false)', pg_temp.car(p_more)), p_like) $$;
CREATE FUNCTION pg_temp.days(x jsonb) RETURNS numeric LANGUAGE sql AS $$ SELECT round(extract(epoch FROM (x->'shown'->>'until')::timestamptz - (x->'shown'->>'from')::timestamptz) / 86400, 3) $$;
-- Time passes: what was approved p days ago.
CREATE FUNCTION pg_temp.later(t text, p interval) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE offers.post SET shown = shown || jsonb_build_object('from', (shown->>'from')::timestamptz - p, 'until', (shown->>'until')::timestamptz - p) WHERE title LIKE t || '%' $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;
-- An advert of a bank, as before this migration, can't come back.
SELECT pg_temp.yes(to_regprocedure('api.offer_publish(uuid,bigint)') IS NULL AND NOT EXISTS (SELECT 1 FROM iam.permission WHERE code IN ('offer.publish', 'offer.withdraw')));
-- 0035: what loans may take of the pay.
SELECT pg_temp.yes((SELECT string_agg(code || ' ' || coalesce(doc->>'maxPaySharePct', '-'), ', ' ORDER BY code) FROM catalog.product WHERE code IN ('mortgage', 'personal_loan', 'leasing', 'education_loan', 'sme_loan', 'credit_card'))
  = 'credit_card -, education_loan 40, leasing 40, mortgage 50, personal_loan 40, sme_loan -');
SELECT pg_temp.yes((SELECT payload->'doc'->'products' @> '[{"code": "mortgage", "maxPaySharePct": 50}]' FROM outbox.event WHERE topic = 'catalog.published' ORDER BY aggregate_version DESC LIMIT 1));
SELECT pg_temp.yes(catalog._needs_approval(doc, doc || '{"maxPaySharePct": 51}') AND NOT catalog._needs_approval(doc, doc || '{"maxPaySharePct": 45}') AND NOT catalog._needs_approval(doc, doc - 'maxPaySharePct')
  AND catalog._needs_approval(doc - 'maxPaySharePct', doc)) FROM catalog.product WHERE code = 'mortgage';
SELECT pg_temp.expect_error(format('SELECT catalog._check_product(%L)', doc || '{"maxPaySharePct": 5}'), 'maxPaySharePct') FROM catalog.product WHERE code = 'mortgage';
SET ROLE :api_role;

-- A draft: nobody sees it.
BEGIN; SELECT pg_temp.who('kj');
SELECT pg_temp.yes(api.offer_posts_view()->'posts' = '[]' AND jsonb_array_length(api.offer_posts_view()->'categories') = 6 AND jsonb_array_length(api.offer_posts_view()->'products') = 17);
SELECT pg_temp.yes(NOT (api.offer_posts_view()->'products'->0) ? 'questions' AND api.offer_posts_view()->'products'->0->>'label' IS NOT NULL);
SELECT pg_temp.save('A car', pg_temp.car('{"title": "  A car, new or used "}'));
SELECT pg_temp.yes(pg_temp.p('A car')->>'title' = 'A car, new or used' AND pg_temp.p('A car')->'shown' = 'null' AND pg_temp.p('A car')->'waiting_by' = 'null' AND pg_temp.sent() IS NULL);
SELECT pg_temp.refused('{"title": "From 6.25% a year"}', 'title');
SELECT pg_temp.refused('{"text": "Only 7% until Friday."}', 'text');
SELECT pg_temp.refused('{"category": "boats"}', 'category');
SELECT pg_temp.refused('{"product": "boats"}', 'this product is not offered');
SELECT pg_temp.refused('{"product": "savings_account", "amount": null, "term": null}', 'Savings Account is not offered');
SELECT pg_temp.refused('{"amount": null, "term": null}', 'the example of');
SELECT pg_temp.refused('{"amount": 1}', 'the example of');
SELECT pg_temp.refused('{"term": 600}', 'the example of');
SELECT pg_temp.refused('{"product": "fixed_deposit"}', 'only a loan has an example');
SELECT pg_temp.refused('{"days": 91}', 'days');
SELECT pg_temp.refused(jsonb_build_object('starts_at', now() + interval '2 years'), 'up to a year');
SELECT pg_temp.refused('{"image": "https://media-uat.ficium.net/offers/x.webp"}', 'post_image_described');
SELECT pg_temp.refused('{"image": "https://evil.example/offers/x.webp", "alt": "A red car"}', 'image');
SELECT pg_temp.refused('{"video": "https://media-uat.ficium.net/offers/12-ab.mp4"}', 'post_video_has_image');
SELECT pg_temp.refused('{"image": "https://media-uat.ficium.net/offers/x.webp", "alt": "A red car", "video": "https://evil.example/offers/12-ab.mp4"}', 'video');
SELECT pg_temp.refused('{"more": [{"image": "https://media-uat.ficium.net/offers/a.webp"}]}', 'post_photos');
SELECT pg_temp.refused('{"image": "https://media-uat.ficium.net/offers/x.webp", "alt": "A red car", "more": [{"image": "https://evil.example/offers/a.webp"}]}', 'post_photos');
SELECT pg_temp.no('A car', 'withdraw', 'nobody is asking');
SELECT pg_temp.save('A car', pg_temp.car(), true);
SELECT pg_temp.yes(pg_temp.p('A car')->>'waiting_by' = 'kj@ficium.net' AND (pg_temp.p('A car')->>'mine')::boolean AND pg_temp.sent() IS NULL);
SELECT pg_temp.no('A car', 'approve', 'four-eyes');
COMMIT;

BEGIN; SELECT pg_temp.who('ro');
SELECT pg_temp.no('A car', 'approve', 'offer.approve');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_save(NULL, NULL, %L, false)', pg_temp.car()), 'offer.edit');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_stop(%L, 1, ''the wording is wrong'')', pg_temp.p('A car')->>'id'), 'offer.edit');
SELECT pg_temp.expect_error('SELECT api.offer_category_save(NULL, ''Boats'')', 'offer.edit');
COMMIT;

-- The second admin rejects, and it is asked for again: by PJ, though KJ wrote it, so neither may approve it.
BEGIN; SELECT pg_temp.who('pj');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_decide(%L, 1, ''approve'', NULL)', pg_temp.p('A car')->>'id'), 'changed since');
SELECT pg_temp.no('A car', 'withdraw', 'only the person who asked');
SELECT pg_temp.no('A car', 'reject', 'reason of 10', 'no');
SELECT pg_temp.decide('A car', 'reject', 'say what a client does next');
SELECT pg_temp.yes(pg_temp.p('A car')->>'note' = 'say what a client does next' AND pg_temp.p('A car')->'waiting_by' = 'null' AND pg_temp.sent() IS NULL);
SELECT pg_temp.save('A car', pg_temp.car(), true);
SELECT pg_temp.yes(pg_temp.p('A car')->>'updated_by' = 'kj@ficium.net' AND pg_temp.p('A car')->'note' = 'null');
SELECT pg_temp.no('A car', 'approve', 'four-eyes');
COMMIT;
BEGIN; SELECT pg_temp.who('kj'); SELECT pg_temp.no('A car', 'approve', 'four-eyes'); COMMIT;

-- A third one can. The days start now, and the app gets it with the categories.
BEGIN; SELECT pg_temp.who('co');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_save(NULL, NULL, %L, false)', pg_temp.car()), 'offer.edit');
SELECT pg_temp.decide('A car', 'approve');
SELECT pg_temp.yes(pg_temp.days(pg_temp.p('A car')) = 14 AND (pg_temp.p('A car')->'shown'->>'from')::timestamptz BETWEEN now() - interval '1 minute' AND clock_timestamp());
SELECT pg_temp.yes(pg_temp.sent()->>'country' = 'MU' AND pg_temp.sent()->>'version' = '1' AND pg_temp.sent()->'categories'->0 = '{"code": "home", "label": "Home"}'
  AND jsonb_array_length(pg_temp.sent()->'posts') = 1 AND pg_temp.sent()->'posts'->0 @> '{"category": "vehicle", "product": "leasing", "title": "A car, new or used", "amount": 800000, "term": 60}');
COMMIT;

-- Nine days on, KJ changes the words and the days. Clients keep the approved one until PJ approves, and its days go on from where they started.
SELECT pg_temp.later('A car', '9 days');
BEGIN; SELECT pg_temp.who('kj');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_save(%L, %L, %L, true)', pg_temp.p('A car')->>'id', pg_temp.p('A car')->>'version', pg_temp.car()), 'clients already see this');
SELECT pg_temp.expect_error(format('SELECT api.offer_post_delete(%L, %L)', pg_temp.p('A car')->>'id', pg_temp.p('A car')->>'version'), 'take it off first');
SELECT pg_temp.save('A car', pg_temp.car('{"title": "A car or a motorcycle", "days": 7}'), true);
SELECT pg_temp.yes(pg_temp.p('A car')->'shown'->>'title' = 'A car, new or used' AND pg_temp.sent()->>'version' = '1');
COMMIT;
BEGIN; SELECT pg_temp.who('pj'); SELECT pg_temp.no('A car', 'approve', 'more than 7 days already'); COMMIT;
BEGIN; SELECT pg_temp.who('kj'); SELECT pg_temp.save('A car', pg_temp.car('{"title": "A car or a motorcycle", "days": 21}'), true); COMMIT;
BEGIN; SELECT pg_temp.who('pj');
SELECT pg_temp.decide('A car', 'approve');
SELECT pg_temp.yes(pg_temp.days(pg_temp.p('A car')) = 21 AND (pg_temp.p('A car')->'shown'->>'from')::timestamptz < now() - interval '8 days' AND pg_temp.sent()->'posts'->0->>'title' = 'A car or a motorcycle');
-- Taken off at once, with a reason, also by somebody who only approves (below). The app is told it has ended, so its requests still count.
SELECT pg_temp.expect_error(format('SELECT api.offer_post_stop(%L, %L, ''x'')', pg_temp.p('A car')->>'id', pg_temp.p('A car')->>'version'), 'reason of 10');
COMMIT;
BEGIN; SELECT pg_temp.who('co');
SELECT pg_temp.yes(api.offer_post_stop((pg_temp.p('A car')->>'id')::uuid, (pg_temp.p('A car')->>'version')::bigint, 'the picture shows a brand')::text = '');
SELECT pg_temp.yes((pg_temp.sent()->'posts'->0->>'until')::timestamptz <= clock_timestamp() AND (pg_temp.p('A car')->'shown'->>'until')::timestamptz <= clock_timestamp());
SELECT pg_temp.expect_error(format('SELECT api.offer_post_stop(%L, %L, ''the picture shows a brand'')', pg_temp.p('A car')->>'id', pg_temp.p('A car')->>'version'), 'do not see');
COMMIT;

-- The same words again: new days. And one that starts later, taken off before anybody saw it.
BEGIN; SELECT pg_temp.who('kj');
SELECT pg_temp.save('A car', pg_temp.car('{"title": "A car or a motorcycle", "days": 21}'), true);
SELECT pg_temp.save('Put', pg_temp.car(jsonb_build_object('title', 'Put money aside', 'category', 'savings', 'product', 'savings_plan', 'amount', NULL, 'term', NULL, 'days', 7, 'starts_at', now() + interval '3 days')), true);
COMMIT;
BEGIN; SELECT pg_temp.who('pj');
SELECT pg_temp.decide('A car', 'approve'); SELECT pg_temp.decide('Put', 'approve');
SELECT pg_temp.yes(pg_temp.days(pg_temp.p('A car')) = 21 AND (pg_temp.p('A car')->'shown'->>'from')::timestamptz > now() - interval '1 minute');
SELECT pg_temp.yes(pg_temp.days(pg_temp.p('Put')) = 7 AND (pg_temp.p('Put')->'shown'->>'from')::timestamptz BETWEEN now() + interval '71 hours' AND now() + interval '72 hours 1 minute');
SELECT pg_temp.yes(jsonb_array_length(pg_temp.sent()->'posts') = 2);
SELECT pg_temp.yes(api.offer_post_stop((pg_temp.p('Put')->>'id')::uuid, (pg_temp.p('Put')->>'version')::bigint, 'not before the summer')::text = '');
SELECT pg_temp.yes(pg_temp.p('Put')->'shown' = 'null' AND jsonb_array_length(pg_temp.sent()->'posts') = 1);
COMMIT;

-- An ended one leaves the document after 30 days, and can be deleted. What it was stays in the history.
SELECT pg_temp.later('A car', '52 days');
BEGIN; SELECT pg_temp.who('kj');
SELECT pg_temp.save('Put', pg_temp.car('{"title": "Put money aside", "category": "savings", "product": "savings_plan", "amount": null, "term": null, "days": 7, "image": "https://media-uat.ficium.net/offers/x.webp", "alt": "A jar of coins", "video": "https://media-uat.ficium.net/offers/12-ab.mp4", "more": [{"image": "https://media-uat.ficium.net/offers/b.webp", "alt": "Coins"}, {"image": "https://media-uat.ficium.net/offers/a.webp"}]}'), true); COMMIT;
BEGIN; SELECT pg_temp.who('pj'); SELECT pg_temp.decide('Put', 'approve');
SELECT pg_temp.yes(jsonb_array_length(pg_temp.sent()->'posts') = 1 AND pg_temp.sent()->'posts'->0->>'product' = 'savings_plan' AND pg_temp.sent()->'posts'->0->>'video' LIKE '%.mp4' AND pg_temp.sent()->'posts'->0->'more' = '[{"image": "https://media-uat.ficium.net/offers/b.webp", "alt": "Coins"}, {"image": "https://media-uat.ficium.net/offers/a.webp"}]'); COMMIT;
BEGIN; SELECT pg_temp.who('kj');
SELECT pg_temp.yes(api.offer_post_delete((pg_temp.p('A car')->>'id')::uuid, (pg_temp.p('A car')->>'version')::bigint)::text = '' AND pg_temp.p('A car') IS NULL);
SELECT pg_temp.yes(api.offer_posts_view()->'history'->0->>'action' = 'offer_post.deleted' AND api.offer_posts_view()->'history'->0->'post'->>'title' = 'A car or a motorcycle');

-- Categories: named once, in the order given, and never gone while an offer has one. The app is told each time.
SELECT pg_temp.expect_error('SELECT api.offer_category_save(NULL, '' home '')', 'already a category called home');
SELECT pg_temp.expect_error('SELECT api.offer_category_save(NULL, ''X'')', '2 to 24');
SELECT pg_temp.yes(api.offer_category_save(NULL, 'Boats')::text = '' AND api.offer_category_save('home', 'Your home')::text = '');
SELECT pg_temp.yes(pg_temp.sent()->'categories'->0->>'label' = 'Your home' AND pg_temp.sent()->'categories'->6->>'label' = 'Boats' AND pg_temp.sent()->'categories'->6->>'code' ~ '^c[0-9a-f]{12}$');
SELECT pg_temp.expect_error('SELECT api.offer_category_delete(''savings'')', 'Savings still has offers');
SELECT pg_temp.expect_error('SELECT api.offer_category_delete(''boats'')', 'no longer exists');
SELECT pg_temp.yes(api.offer_category_delete(pg_temp.sent()->'categories'->6->>'code')::text = '' AND jsonb_array_length(pg_temp.sent()->'categories') = 6);
SELECT pg_temp.expect_error('SELECT api.offer_category_order(''{home,vehicle}'')', 'changed since');
SELECT pg_temp.yes(api.offer_category_order('{savings,home,vehicle,personal,education,investments}')::text = '' AND pg_temp.sent()->'categories'->0->>'code' = 'savings');
SELECT pg_temp.yes(api.offer_category_save(NULL, 'Extra ' || n)::text = '') FROM generate_series(1, 6) n;
SELECT pg_temp.expect_error('SELECT api.offer_category_save(NULL, ''Extra 7'')', 'up to 12');

-- At most 100 go out, ended ones of the last 30 days included: the app takes a document of up to 256 KB, and this one is as long as it gets.
RESET ROLE;
INSERT INTO offers.post (country, category, product, title, text, image, video, alt, amount, term, days, updated_by, shown)
SELECT 'MU', 'home', 'leasing', repeat('é', 60), repeat('é', 400), 'https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.webp', 'https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.mp4', repeat('é', 200), 800000, 60, 14, :'kj',
       jsonb_build_object('category', 'home', 'product', 'leasing', 'title', repeat('é', 60), 'text', repeat('é', 400), 'image', 'https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.webp',
         'video', 'https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.mp4', 'alt', repeat('é', 200), 'amount', 800000, 'term', 60, 'days', 14, 'from', now() - interval '20 days', 'until', now() - interval '6 days') FROM generate_series(1, 99);
SET ROLE :api_role;
SELECT pg_temp.save('One too', pg_temp.car('{"title": "One too many"}'), true);
COMMIT;
BEGIN; SELECT pg_temp.who('pj'); SELECT pg_temp.no('One too', 'approve', 'up to 100 offers'); COMMIT;
BEGIN; SELECT pg_temp.who('kj'); SELECT pg_temp.yes(api.offer_category_save('home', 'Home')::text = '' AND jsonb_array_length(pg_temp.sent()->'posts') = 100 AND octet_length(pg_temp.sent()::text) < 240000);
SELECT pg_temp.yes(NOT pg_temp.sent()->'posts'->0 ?| '{days,starts_at}');

-- No limit for one offer, but all together must fit what the app takes: refused in words, and clients keep what they have.
SELECT pg_temp.save('Put', pg_temp.car('{"title": "Put a lot of photos", "category": "savings", "product": "savings_plan", "amount": null, "term": null, "days": 7, "image": "https://media-uat.ficium.net/offers/x.webp", "alt": "A jar of coins"}')
  || jsonb_build_object('more', (SELECT jsonb_agg(jsonb_build_object('image', 'https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.webp')) FROM generate_series(1, 1500))), true);
COMMIT;
BEGIN; SELECT pg_temp.who('pj'); SELECT pg_temp.no('Put', 'approve', 'more photos and text than the app can take'); COMMIT;
BEGIN; SELECT pg_temp.who('kj');

-- A product that is switched off meanwhile.
SELECT pg_temp.save('Put', pg_temp.car('{"title": "Put a little aside", "category": "savings", "product": "savings_plan", "amount": null, "term": null, "days": 7}'), true);
SELECT pg_temp.yes(api.catalog_save_product('savings_plan', x->'doc' || '{"active": false}', (x->>'version')::bigint, 'no bank offers it now') IS NOT NULL) FROM jsonb_array_elements(api.catalog_view()->'products') x WHERE x->>'code' = 'savings_plan';
COMMIT;
BEGIN; SELECT pg_temp.who('pj');
SELECT pg_temp.no('Put', 'approve', 'is not offered to clients');
SELECT pg_temp.expect_error('SELECT * FROM offers.post', 'permission denied');
SELECT pg_temp.expect_error('SELECT offers._publish_posts(''MU'', NULL)', 'permission denied');
COMMIT;
