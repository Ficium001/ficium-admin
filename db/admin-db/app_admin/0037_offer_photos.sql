-- 0037_offer_photos.sql: an offer can have as many photos as its writer likes (KJ, 1 Jan 2027). Clients swipe through them.
--
-- The first photo stays in image, which apps from before show alone; the rest are in more, in order. With a video, the video comes
-- first and image is its still. There is no limit for one offer. All the offers together must fit what the app takes at once
-- (256 KB, only words and links: over a thousand photos); an approval that would pass it is refused, and says so.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

/** [{"image": our media host, "alt"?: what it shows}], at least one. */
CREATE FUNCTION offers._photos_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_typeof(p) = 'array' AND p <> '[]' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]' END) x
    WHERE jsonb_typeof(x) <> 'object' OR coalesce(x->>'image', '') !~ '^https://media(-[a-z]+)?\.ficium\.net/offers/[0-9a-zA-Z-]+\.(jpg|png|webp)$'
       OR (x ? 'alt' AND coalesce(length(x->>'alt'), 0) NOT BETWEEN 1 AND 200) OR x - '{image,alt}'::text[] <> '{}')
$$;
REVOKE EXECUTE ON FUNCTION offers._photos_ok(jsonb) FROM PUBLIC;
ALTER TABLE offers.post ADD COLUMN more jsonb, ADD CONSTRAINT post_photos CHECK (more IS NULL OR (image IS NOT NULL AND offers._photos_ok(more)));
COMMENT ON COLUMN offers.post.more IS 'The photos after the first one (image), in order.';

DO $do$
DECLARE e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('offers._draft(offers.post)', $a$'alt', p.alt,$a$, $b$'alt', p.alt, 'more', p.more,$b$),
    ('api.offer_post_save(uuid,bigint,jsonb,boolean)', $a$p.alt := nullif(btrim(p_post->>'alt'), '');$a$, $b$p.alt := nullif(btrim(p_post->>'alt'), ''); p.more := nullif(p_post->'more', 'null');$b$),
    ('api.offer_post_save(uuid,bigint,jsonb,boolean)', $a$image, video, alt, amount, term, days$a$, $b$image, video, alt, more, amount, term, days$b$),
    ('api.offer_post_save(uuid,bigint,jsonb,boolean)', $a$p.video, p.alt, p.amount$a$, $b$p.video, p.alt, p.more, p.amount$b$),
    ('api.offer_post_save(uuid,bigint,jsonb,boolean)', $a$alt = p.alt,$a$, $b$alt = p.alt, more = p.more,$b$)) v(f, was, becomes) LOOP
    d := pg_get_functiondef(e.f::regprocedure);
    IF length(d) - length(replace(d, e.was, '')) <> length(e.was) THEN RAISE EXCEPTION '0037: % is not as expected: %', e.f, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION offers._publish_posts(p_country text, p_event uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v bigint; doc jsonb;
BEGIN
  INSERT INTO offers.post_state AS s (country, version) VALUES (p_country, 1)
  ON CONFLICT (country) DO UPDATE SET version = s.version + 1 RETURNING version INTO v;
  doc := jsonb_build_object('country', p_country, 'version', v,
    'categories', (SELECT jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label) ORDER BY c.sort, c.code) FROM offers.category c),
    'posts', coalesce((SELECT jsonb_agg(p.shown - '{days,starts_at}'::text[] || jsonb_build_object('id', p.id) ORDER BY p.id) FROM offers.post p
                        WHERE p.country = p_country AND offers._kept(p)), '[]'));
  IF octet_length(doc::text) > 240000 THEN
    RAISE EXCEPTION 'all the offers together hold more photos and text than the app can take: delete offers that have ended, or use fewer photos' USING ERRCODE = '22023';
  END IF;
  PERFORM outbox.enqueue('offers.published', 'offers', p_country, v, doc, p_event);
END $$;
