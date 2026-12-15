-- READ-ONLY check AFTER applying 0050_no_double_charge_on_superseded_checkout.sql
-- — ONE SELECT statement; it cannot change anything. Every row must show
-- ok = true; the last row is the verdict.
with fn as (select p.* from pg_proc p where p.oid = to_regprocedure('public.settle_payment(text,text,bigint,text)'))
, checks(n, check_name, ok) as (values
  (1, 'settle_payment(text, text, bigint, text) exists', exists (select 1 from fn)),
  (2, 'duplicate check present: later confirmed booking by the same purchaser', exists (select 1 from fn where prosrc like '%created_at > v_booking.created_at%' and prosrc like '%Duplicate payment%')),
  (3, 'duplicate check present: hold released because an earlier checkout was paid', exists (select 1 from fn where prosrc like '%paid_booking_id%')),
  (4, 'capacity is checked before any hold is released', exists (select 1 from fn where position('v_taken + v_booking.quantity > v_event.capacity' in prosrc) < position('with released as' in prosrc)
      and position('with released as' in prosrc) > 0)),
  (5, 'unchanged parts kept (amount check, cancelled check, idempotent confirm, late audit)', exists (select 1 from fn where prosrc like '%does not match the booking total%'
      and prosrc like '%already cancelled%' and prosrc like '%already_confirmed%' and prosrc like '%payment.late_accepted%')),
  (6, 'SECURITY DEFINER with a fixed search_path', exists (select 1 from fn where prosecdef and proconfig::text like '%search_path%')),
  (7, 'only service_role may execute it', has_function_privilege('service_role', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0050 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
