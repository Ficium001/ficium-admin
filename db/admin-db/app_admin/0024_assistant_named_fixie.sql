-- 0024_assistant_named_fixie.sql — the AI assistant is now called Fixie (KJ, 23 Dec 2026).
-- Words staff read only. Setting keys (app.fia_*) and values stay as they are: the app and the
-- App DB read them. There is no paid plan, so the monthly allowance is no longer called "free".
SET LOCAL ROLE app_admin_owner;
SET LOCAL search_path = pg_catalog;

UPDATE config.setting
   SET label = regexp_replace(label, '\mFia\M', 'Fixie', 'g'),
       grp = regexp_replace(grp, '\mFia\M', 'Fixie', 'g'),
       description = regexp_replace(description, '\mFia\M', 'Fixie', 'g')
 WHERE concat_ws(' ', label, grp, description) ~ '\mFia\M';

UPDATE config.setting
   SET label = 'Fixie messages per month', description = 'Fixie messages a client gets each calendar month'
 WHERE key = 'app.fia_free_messages';

UPDATE traffic.channel SET label = 'Fixie advisor' WHERE key = 'ai.advisor_out';

UPDATE credential.item SET purpose = regexp_replace(purpose, '\mFia\M', 'Fixie', 'g')
 WHERE key = 'anthropic_api_key';
