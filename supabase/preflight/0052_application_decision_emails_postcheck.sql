-- READ-ONLY check AFTER applying 0052_application_decision_emails.sql — ONE
-- SELECT statement; it cannot change anything. Every row must show ok = true;
-- the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'queue trigger on application_notifications', exists (select 1 from pg_trigger where tgname = 'application_notifications_queue_email' and not tgisinternal)),
  (2, 'notify_on_application_decision records rejections', exists (select 1 from pg_proc where proname = 'notify_on_application_decision'
      and prosrc like '%application_notifications%' and prosrc like '%''rejection''%' and prosrc like '%perform notify(%')),
  (3, 'status ''sending'' allowed', exists (select 1 from pg_constraint where conname = 'application_notifications_status_check'
      and pg_get_constraintdef(oid) like '%sending%')),
  (4, 'claim_application_email: service_role only',
      has_function_privilege('service_role', 'public.claim_application_email(uuid,boolean)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.claim_application_email(uuid,boolean)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.claim_application_email(uuid,boolean)', 'EXECUTE')),
  (5, 'functions are SECURITY DEFINER with a fixed search_path',
      (select count(*) from pg_proc where proname in ('claim_application_email', 'queue_application_email', 'application_email_enabled', 'notify_on_application_decision')
         and prosecdef and proconfig::text like '%search_path%') = 4),
  (6, 'setting notifications.send_rejection_emails exists', exists (select 1 from public.system_settings where key = 'notifications.send_rejection_emails'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0052 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
