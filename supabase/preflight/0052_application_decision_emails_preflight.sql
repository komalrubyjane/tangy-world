-- READ-ONLY preflight for 0052_application_decision_emails.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict. Rows 7-8 are informational.
--
-- 0052 adds a trigger that queues an email for each NEW
-- application_notifications row, records rejections in that table, adds
-- claim_application_email / application_email_enabled, the status 'sending'
-- and the setting notifications.send_rejection_emails. It does not touch
-- existing rows: nothing already pending is queued by this migration.
with checks(n, check_name, ok) as (values
  (1, 'application_notifications exists with the approval/rejection type check',
      exists (select 1 from pg_constraint where conrelid = 'public.application_notifications'::regclass and pg_get_constraintdef(oid) like '%rejection%')),
  (2, 'not applied yet: no queue trigger on application_notifications',
      not exists (select 1 from pg_trigger where tgname = 'application_notifications_queue_email')),
  (3, 'email_outbox has a unique dedupe_key', exists (select 1 from pg_constraint where conrelid = 'public.email_outbox'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) like '%dedupe_key%')),
  (4, 'notify_on_application_decision is still the 0018 version (no rejection row yet)',
      exists (select 1 from pg_proc where proname = 'notify_on_application_decision' and prosrc not like '%application_notifications%')),
  (5, 'the three decision triggers exist (collaborations, crew_applications, artists)',
      (select count(*) from pg_trigger where tgname in ('collaborations_decision_notify', 'crew_applications_decision_notify', 'artists_decision_notify')) = 3),
  (6, 'setting notifications.send_approval_emails exists', exists (select 1 from public.system_settings where key = 'notifications.send_approval_emails')),
  (7, '(informational) approval emails still pending or failed from before: '
      || (select count(*) from public.application_notifications where status in ('pending', 'failed'))::text
      || ' — not queued by 0052; send them from Applications if wanted', true),
  (8, '(informational) rejected applications with an account (never emailed): '
      || ((select count(*) from public.collaborations where status = 'rejected' and user_id is not null)
        + (select count(*) from public.crew_applications where status = 'rejected' and user_id is not null)
        + (select count(*) from public.artists where status = 'rejected' and user_id is not null))::text, true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0052' else 'VERDICT: STOP — do not apply 0052' end, bool_and(ok) from checks
order by n;
