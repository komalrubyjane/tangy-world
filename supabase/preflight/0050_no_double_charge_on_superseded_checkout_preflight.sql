-- READ-ONLY preflight for 0050_no_double_charge_on_superseded_checkout.sql —
-- ONE SELECT statement; it cannot change anything.
--
-- 0050 replaces the body of settle_payment(text, text, bigint, text) (0027)
-- with the same signature, SECURITY DEFINER, search_path and grants. It
-- changes no data. Rows 7-8 are informational: they show how often the old
-- behaviour has already happened (bookings to look at for refunds).
--
-- Every row must show ok = true; the last row is the verdict.
with fn as (select p.* from pg_proc p where p.oid = to_regprocedure('public.settle_payment(text,text,bigint,text)'))
, checks(n, check_name, ok) as (values
  (1, 'settle_payment(text, text, bigint, text) exists', exists (select 1 from fn)),
  (2, 'it is still the 0027 version (no 0050 duplicate check yet)', exists (select 1 from fn where prosrc like '%payment.late_accepted%' and prosrc not like '%paid_booking_id%')),
  (3, 'SECURITY DEFINER with a fixed search_path', exists (select 1 from fn where prosecdef and proconfig::text like '%search_path%')),
  (4, 'only service_role may execute it', has_function_privilege('service_role', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')),
  (5, 'helpers exist: confirm_booking_and_issue_tickets(uuid), waitlist_held_seats(uuid, uuid)',
      to_regprocedure('public.confirm_booking_and_issue_tickets(uuid)') is not null and to_regprocedure('public.waitlist_held_seats(uuid,uuid)') is not null),
  (6, 'audit_logs has action, resource_type, resource_id, metadata',
      (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'audit_logs' and column_name in ('action', 'resource_type', 'resource_id', 'metadata')) = 4),
  (7, '(informational) late payments accepted so far: ' || (select count(*) from public.audit_logs where action = 'payment.late_accepted')::text, true),
  (8, '(informational) accounts with 2+ confirmed bookings for one session: '
      || (select count(*) from (select user_id, event_id from public.bookings where status = 'confirmed' and user_id is not null
                                group by user_id, event_id having count(*) > 1) d)::text || ' (check these for double charges)', true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0050' else 'VERDICT: STOP — do not apply 0050' end, bool_and(ok) from checks
order by n;
