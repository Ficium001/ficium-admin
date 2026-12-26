-- 0026_alert_emails.sql — what clients are emailed: on or off, the words, and two times (app migration
-- 20261229090000_alert_emails adds the same keys and values and must run first).
--
-- They are ordinary settings (App settings, area Alerts). Switching an email off takes a second admin; the
-- words and the times apply at once. {product} in the text becomes "personal loan" and so on.
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

INSERT INTO config.setting (key, value, value_type, description, label, grp, unit, min_value, max_value, shown) VALUES
  ('alerts.rest_at_hour',    '18', 'integer', 'The first new offer of the day is emailed at once, the others together at this hour (Mauritius time)',
     'New offers: the rest at', 'Alerts', ':00', 8, 21, true),
  ('alerts.message_minutes', '10', 'integer', 'A message is emailed only if the client has not read it after this long',
     'Messages: wait', 'Alerts', 'minutes', 1, 1440, true);

INSERT INTO config.setting (key, value, value_type, description, label, grp, safer, shown)
SELECT 'alerts.' || a.alert || '.' || x.part, x.v, x.t, x.d, a.label || ': ' || x.l, 'Alerts', x.safer, true
  FROM (VALUES
    ('new_offer',    'New offer',              'You have a new offer',              'You have a new offer for your {product}. Sign in to see what you would pay each month and in total.'),
    ('offer_ending', 'Offers about to end',    'Your offers end soon',              'The time to choose an offer for your {product} is almost over. Sign in to compare them.'),
    ('bank_answer',  'Bank''s answer',         'The bank has answered you',         'The bank has decided on your {product}. Sign in to see its answer and what happens next.'),
    ('bank_late',    'Bank''s answer is late', 'The bank hasn''t answered yet',     'The bank was due to answer you about your {product}. You can wait, or take another offer. Sign in to choose.'),
    ('message',      'Message',                'You have a message about your request', 'There is a message for you about your {product}. Sign in to read it and reply.'),
    ('id_check',     'ID check',               'Your ID check is done',             'We have finished checking your ID. Sign in to see the result.'),
    ('money',        'Did the money arrive?',  'Did your money arrive?',            'Tell us whether the money for your {product} arrived. It takes a moment.'),
    ('no_offers',    'Closed with no offers',  'Your request has closed',           'Your request for a {product} closed with no offers. Sign in to see what you can do next.')
  ) a(alert, label, subject, body),
  LATERAL (VALUES
    ('on',      'true'::jsonb,           'boolean', 'email', 'Whether clients are emailed about this. It always shows in the app.', 'true'),
    ('subject', to_jsonb(a.subject), 'string',  'subject', 'The subject line. No rate, no bank name.', NULL),
    ('body',    to_jsonb(a.body),    'string',  'text', 'The message, after "Hello Priya,". {product} becomes "personal loan". No rate, no bank name.', NULL)
  ) x(part, v, t, l, d, safer);

INSERT INTO traffic.channel (key, direction, label, peer, description, pausable, lock_reason) VALUES
  ('mail.out', 'outbound', 'Emails to clients', 'Resend',
     'Alerts and invitations to a joint request. While paused, alerts wait and are tried again for about three hours.', true, NULL);
