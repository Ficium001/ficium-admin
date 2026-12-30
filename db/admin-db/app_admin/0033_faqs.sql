-- 0033_faqs.sql — common questions with ready answers, shown in the borrower app next to Fixie (KJ, 30 Dec 2026).
-- An answer that is the same for everybody is instant, approved, and uses none of a client's Fixie messages.
-- App migration 20270110090000_faqs adds the topic faq.published and must run first.
--
-- Four-eyes: what clients read is approved by a second admin (faq.approve), never by whoever asked or last edited it.
-- Editing changes the draft only: clients keep reading the approved text (shown) until the new one is approved.
-- Hiding one is immediate (cutting off a wrong answer never waits), and so is the order.
-- Each country has its own list, published as one versioned document.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

CREATE SCHEMA content;

CREATE TABLE content.faq (
  id            uuid PRIMARY KEY DEFAULT util.uuid_v7(),
  country       text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  sort          integer NOT NULL,
  topic         text NOT NULL CHECK (length(btrim(topic)) BETWEEN 1 AND 40),
  question      text NOT NULL CHECK (length(btrim(question)) BETWEEN 5 AND 140),
  answer        text NOT NULL CHECK (length(btrim(answer)) BETWEEN 10 AND 1500),
  shown         jsonb,                                   -- the approved text clients read; NULL: not shown
  waiting_by    uuid REFERENCES iam.admin_user(id),      -- who asked to show the text above
  waiting_since timestamptz,
  note          text CHECK (length(note) <= 2000),       -- why it was last rejected
  version       bigint NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by    uuid REFERENCES iam.admin_user(id),      -- who last changed the text
  CHECK ((waiting_by IS NULL) = (waiting_since IS NULL))
);
COMMENT ON TABLE content.faq IS 'Common questions and their answers for the borrower app. shown is what clients read, approved by a second admin; topic, question and answer are the draft.';
CREATE INDEX faq_country_idx ON content.faq (country, sort);
CREATE INDEX faq_waiting_by_idx ON content.faq (waiting_by) WHERE waiting_by IS NOT NULL;
CREATE INDEX faq_updated_by_idx ON content.faq (updated_by);
CREATE TABLE content.faq_state (country text PRIMARY KEY, version bigint NOT NULL);
COMMENT ON TABLE content.faq_state IS 'Version of the list last sent to the borrower app, for each country.';

CREATE FUNCTION content._draft(f content.faq) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('topic', f.topic, 'question', f.question, 'answer', f.answer)
$$;

CREATE FUNCTION content._publish_faqs(p_country text, p_event uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO content.faq_state AS s (country, version) VALUES (p_country, 1)
  ON CONFLICT (country) DO UPDATE SET version = s.version + 1 RETURNING version INTO v;
  PERFORM outbox.enqueue('faq.published', 'faq', p_country, v, jsonb_build_object('country', p_country, 'version', v, 'items',
    coalesce((SELECT jsonb_agg(f.shown || jsonb_build_object('id', f.id) ORDER BY f.sort, f.id)
                FROM content.faq f WHERE f.country = p_country AND f.shown IS NOT NULL), '[]')), p_event);
END $$;

/** The row, locked, as the admin last saw it. */
CREATE FUNCTION content._lock_faq(p_id uuid, p_version bigint) RETURNS content.faq
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE f content.faq;
BEGIN
  SELECT * INTO f FROM content.faq WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'this question no longer exists' USING ERRCODE = 'P0002'; END IF;
  IF f.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'this question changed since you opened it' USING ERRCODE = '40001'; END IF;
  RETURN f;
END $$;

INSERT INTO iam.permission (code, description) VALUES
  ('faq.read',    'View the common questions'),
  ('faq.change',  'Write, order and hide common questions, and ask for them to be shown'),
  ('faq.approve', 'Approve the text of a common question (never one you asked for or last edited)');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('super_admin', 'faq.read'), ('super_admin', 'faq.change'), ('super_admin', 'faq.approve'),
  ('compliance', 'faq.read'), ('compliance', 'faq.approve'),
  ('operations', 'faq.read'), ('operations', 'faq.change'), ('read_only', 'faq.read');

CREATE FUNCTION api.faq_view() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := iam.require('faq.read');
BEGIN
  RETURN jsonb_build_object(
    'actor', iam._email(me),
    'can', jsonb_build_object('change', iam.has_permission(me, 'faq.change'), 'approve', iam.has_permission(me, 'faq.approve')),
    'faqs', coalesce((SELECT jsonb_agg(content._draft(f) || jsonb_build_object(
        'id', f.id, 'country', f.country, 'shown', f.shown, 'version', f.version, 'note', f.note,
        'waiting_by', iam._email(f.waiting_by), 'waiting_since', f.waiting_since,
        'mine', coalesce(f.waiting_by = me, false), 'edited_by_me', coalesce(f.updated_by = me, false),
        'updated_at', f.updated_at, 'updated_by', iam._email(f.updated_by)) ORDER BY f.country, f.sort, f.id) FROM content.faq f), '[]'),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.chain_pos, 'at', e.occurred_at, 'action', e.action,
        'question', coalesce(e.after->>'question', e.before->>'question'), 'answer', coalesce(e.after->>'answer', e.before->>'answer'),
        'actor', coalesce(iam._email(e.actor_id), 'system'), 'reason', e.reason) ORDER BY e.chain_pos DESC)
      FROM (SELECT * FROM audit.event WHERE action LIKE 'faq.%' ORDER BY chain_pos DESC LIMIT 200) e), '[]'));
END $$;

/** A new question (no id) or a new draft of one. Takes back a request that was waiting: it was for the old text. */
CREATE FUNCTION api.faq_save(p_id uuid, p_version bigint, p_country text, p_topic text, p_question text, p_answer text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('faq.change'); old content.faq; f content.faq;
BEGIN
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM content.faq WHERE country = p_country) >= 100 THEN
      RAISE EXCEPTION 'a country has up to 100 questions: delete one first' USING ERRCODE = '22023';
    END IF;
    INSERT INTO content.faq (country, sort, topic, question, answer, updated_by)
    VALUES (p_country, coalesce((SELECT max(sort) FROM content.faq WHERE country = p_country), 0) + 10, btrim(p_topic), btrim(p_question), btrim(p_answer), a)
    RETURNING * INTO f;
  ELSE
    old := content._lock_faq(p_id, p_version);
    UPDATE content.faq SET topic = btrim(p_topic), question = btrim(p_question), answer = btrim(p_answer), updated_by = a, updated_at = clock_timestamp(),
           waiting_by = NULL, waiting_since = NULL, note = NULL, version = version + 1
     WHERE id = p_id RETURNING * INTO f;
  END IF;
  PERFORM audit.record('faq.saved', 'faq', f.id::text, NULL, CASE WHEN old.id IS NULL THEN NULL ELSE content._draft(old) END, content._draft(f));
  RETURN f.id;
END $$;

/** Asks for drafts to be shown to clients. */
CREATE FUNCTION api.faq_ask(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('faq.change'); f content.faq; n int := 0;
BEGIN
  FOR f IN SELECT * FROM content.faq WHERE id = ANY (p_ids) ORDER BY id FOR UPDATE LOOP
    CONTINUE WHEN f.waiting_by IS NOT NULL OR f.shown IS NOT DISTINCT FROM content._draft(f);
    UPDATE content.faq SET waiting_by = a, waiting_since = clock_timestamp(), note = NULL, version = version + 1 WHERE id = f.id;
    PERFORM audit.record('faq.asked', 'faq', f.id::text, NULL, f.shown, content._draft(f));
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'there is nothing to ask for: clients already see this text, or it is waiting' USING ERRCODE = '22023'; END IF;
  RETURN n;
END $$;

CREATE FUNCTION api.faq_decide(p_id uuid, p_version bigint, p_op text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require(CASE WHEN p_op = 'withdraw' THEN 'faq.change' ELSE 'faq.approve' END); f content.faq; ev uuid;
        v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF p_op IS NULL OR p_op NOT IN ('approve', 'reject', 'withdraw') THEN RAISE EXCEPTION 'unknown decision' USING ERRCODE = '22023'; END IF;
  IF p_op = 'reject' THEN v_note := util.require_reason(p_note); END IF;
  IF length(v_note) > 2000 THEN RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023'; END IF;
  f := content._lock_faq(p_id, p_version);
  IF f.waiting_by IS NULL THEN RAISE EXCEPTION 'nobody is asking to show this question' USING ERRCODE = '22023'; END IF;
  IF p_op = 'withdraw' THEN
    IF f.waiting_by <> a THEN RAISE EXCEPTION 'only the person who asked can withdraw a request' USING ERRCODE = '42501'; END IF;
  ELSIF f.waiting_by = a OR f.updated_by IS NOT DISTINCT FROM a THEN
    RAISE EXCEPTION 'four-eyes: you asked for this or wrote it, so another admin decides' USING ERRCODE = '42501';
  END IF;
  UPDATE content.faq SET waiting_by = NULL, waiting_since = NULL, version = version + 1, note = CASE WHEN p_op = 'reject' THEN v_note END,
         shown = CASE WHEN p_op = 'approve' THEN content._draft(f) ELSE shown END WHERE id = f.id;
  ev := audit.record(CASE p_op WHEN 'approve' THEN 'faq.approved' WHEN 'reject' THEN 'faq.rejected' ELSE 'faq.withdrawn' END,
                     'faq', f.id::text, v_note, f.shown, content._draft(f) || jsonb_build_object('requested_by', iam._email(f.waiting_by)));
  IF p_op = 'approve' THEN PERFORM content._publish_faqs(f.country, ev); END IF;
END $$;

/** Takes a question away from clients at once. The draft stays. */
CREATE FUNCTION api.faq_hide(p_id uuid, p_version bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('faq.change'); r text := util.require_reason(p_reason); f content.faq := content._lock_faq(p_id, p_version);
BEGIN
  IF f.shown IS NULL THEN RAISE EXCEPTION 'clients do not see this question' USING ERRCODE = '22023'; END IF;
  UPDATE content.faq SET shown = NULL, version = version + 1 WHERE id = f.id;
  PERFORM content._publish_faqs(f.country, audit.record('faq.hidden', 'faq', f.id::text, r, f.shown, NULL));
END $$;

CREATE FUNCTION api.faq_delete(p_id uuid, p_version bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('faq.change'); f content.faq := content._lock_faq(p_id, p_version);
BEGIN
  IF f.shown IS NOT NULL THEN RAISE EXCEPTION 'clients see this question: hide it first' USING ERRCODE = '22023'; END IF;
  DELETE FROM content.faq WHERE id = f.id;
  PERFORM audit.record('faq.deleted', 'faq', f.id::text, NULL, content._draft(f), NULL);
END $$;

/** The order clients see: every question of the country, once. */
CREATE FUNCTION api.faq_order(p_country text, p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a uuid := iam.require('faq.change');
BEGIN
  PERFORM 1 FROM content.faq WHERE country = p_country ORDER BY id FOR UPDATE;
  IF (SELECT array_agg(id ORDER BY id) FROM content.faq WHERE country = p_country) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_ids) x) THEN
    RAISE EXCEPTION 'the list changed since you opened it' USING ERRCODE = '40001';
  END IF;
  UPDATE content.faq f SET sort = o.n * 10 FROM unnest(p_ids) WITH ORDINALITY o(id, n) WHERE f.id = o.id;
  PERFORM content._publish_faqs(p_country, audit.record('faq.ordered', 'faq', p_country, NULL, NULL, NULL));
END $$;

-- ── The first drafts. Nobody sees them until they are approved. ─────────────
INSERT INTO content.faq (country, sort, topic, question, answer) VALUES
('MU', 10, 'How Ficium works', 'What is Ficium?',
$a$Ficium is a marketplace. You say once what you need, to **borrow, save or invest**, and financial institutions can answer with offers. You compare them and choose.

Ficium is not a bank. It doesn't lend, hold your money or decide who gets a loan. Any contract you sign is between you and the institution.$a$),
('MU', 20, 'How Ficium works', 'Does Ficium cost me anything?',
$a$No. Ficium is **free for individuals**.

An institution may pay Ficium a fee when a deal is completed. That fee doesn't change the terms it offers you.

The product itself can have costs, such as interest or bank fees. Read them in the offer before you accept.$a$),
('MU', 30, 'How Ficium works', 'What do banks see about me?',
$a$While your request is open, institutions see a **profile**: for example what you ask for, your income, your debts and your age.

Before you post, the app shows which personal details, if any, are shared at that point, and asks you to agree.

When you accept an offer, that institution gets the details shown to you on the screen, so it can start its own process.$a$),
('MU', 40, 'How Ficium works', 'Do I have to accept an offer?',
$a$No. The choice is always yours, and saying no costs nothing.

- You can compare the offers and accept **one**, or none
- You can cancel an open request at any time
- Ficium never recommends one offer over another$a$),
('MU', 50, 'How Ficium works', 'What happens after I accept an offer?',
$a$1. The institution receives the details shown to you before you confirmed
2. It does **its own checks** and may ask you for documents
3. It says yes or no

Accepting is not yet a contract: the institution can still say no. Your other offers wait until it answers.$a$),
('MU', 60, 'Borrowing', 'What will a bank look at?',
$a$Each bank has its own rules, but most look at:

- **Income:** how much you earn, and how steady it is
- **Debts:** what you already repay each month
- **Credit history:** whether you paid earlier loans on time
- **Your request:** the amount, how long, and what it is for
- **Security:** for a home or vehicle loan, the property or vehicle itself

Complete, up-to-date details help a bank answer you.$a$),
('MU', 70, 'Borrowing', 'What is a debt-to-income ratio?',
$a$It is the part of your monthly income that goes to repaying debts.

**Example:** you earn MUR 50,000 a month and repay MUR 15,000 in loans. Your ratio is 15,000 ÷ 50,000 = **30%**.

The lower it is, the more room you have for a new repayment. Each bank decides how high it accepts.$a$),
('MU', 80, 'Borrowing', 'Does a longer loan cost less?',
$a$Less **each month**, but more **in total**.

Spreading a loan over more years makes each payment smaller. You also pay interest for longer, so the whole loan costs more.

When you compare offers, look at both: the monthly payment and the total you repay.$a$),
('MU', 90, 'Borrowing', 'What is the difference between a fixed and a variable rate?',
$a$**Fixed rate:** the interest rate stays the same for the period agreed, so your payment does too.

**Variable rate:** the rate can go up or down, and your payment or the length of the loan can change with it.

A fixed rate is easier to plan for. A variable rate can turn out cheaper or dearer. Ask how long a fixed rate lasts, and what happens afterwards.$a$),
('MU', 100, 'Borrowing', 'What costs are there besides interest?',
$a$It depends on the loan and the bank. Ask about:

- Processing or arrangement fees
- Insurance, if the loan requires it
- Valuation, notary and registration costs, for a property
- Charges for paying late or repaying early

Ask each institution for the **total amount you will repay**, with everything included. It makes offers easier to compare.$a$),
('MU', 110, 'Borrowing', 'Can I repay a loan early?',
$a$Often yes, but your **contract** decides how, and whether there is a charge.

Before you sign, ask:

- Can I repay all or part of it early?
- Is there a fee, and how is it worked out?
- Will my payments get smaller, or the loan shorter?$a$),
('MU', 120, 'Saving and investing', 'What is a fixed deposit?',
$a$You leave a sum with an institution for an agreed time, at an interest rate agreed at the start.

- You know in advance what you will earn
- Your money is meant to stay there until the end date

Ask when the interest is paid, and what happens on the end date: some deposits renew by themselves.$a$),
('MU', 130, 'Saving and investing', 'What if I need my money before a fixed deposit ends?',
$a$The terms of the deposit decide. Some institutions let you take the money out early but pay less interest or charge you. Others may not allow it.

Ask before you sign. It can help to keep some money for emergencies in an account you can use at any time.$a$),
('MU', 140, 'Saving and investing', 'What is a unit trust?',
$a$A fund that puts together the money of many people and invests it, for example in shares and bonds. You own units, and their value follows the investments.

- It spreads your money over many investments
- The value can go **up or down**, and you can get back less than you put in
- There are fees, which reduce what you earn

Ask for the fund's documents and read the fees and the risks.$a$),
('MU', 150, 'Saving and investing', 'What does risk mean when I invest?',
$a$That the result isn't certain: you can earn less than you hoped, or lose part or all of your money.

In general, a chance of earning more comes with more risk. Before you invest, ask yourself:

- When will I need this money?
- How would I feel if it lost value for a while?
- Do I have savings for emergencies?

Past results don't tell you what will happen next.$a$);

-- ── Rights ──────────────────────────────────────────────────────────────────
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA content FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION api.faq_view(), api.faq_save(uuid, bigint, text, text, text, text), api.faq_ask(uuid[]), api.faq_decide(uuid, bigint, text, text),
  api.faq_hide(uuid, bigint, text), api.faq_delete(uuid, bigint), api.faq_order(text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.faq_view(), api.faq_save(uuid, bigint, text, text, text, text), api.faq_ask(uuid[]), api.faq_decide(uuid, bigint, text, text),
  api.faq_hide(uuid, bigint, text), api.faq_delete(uuid, bigint), api.faq_order(text, uuid[]) TO app_admin_api;
GRANT USAGE ON SCHEMA content TO app_admin_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA content TO app_admin_readonly;
