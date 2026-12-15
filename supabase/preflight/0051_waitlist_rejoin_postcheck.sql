-- READ-ONLY check AFTER applying 0051_waitlist_rejoin.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'no unique (event_id, email) constraint on waitlist',
      not exists (select 1 from pg_constraint c where c.conrelid = 'public.waitlist'::regclass and c.contype = 'u'
                   and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
                         where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) = array['email', 'event_id'])),
  (2, 'index waitlist_one_active_per_user still exists', to_regclass('public.waitlist_one_active_per_user') is not null),
  (3, 'join_waitlist still refuses a second active entry', exists (select 1 from pg_proc where proname = 'join_waitlist' and prosrc like '%ALREADY_WAITLISTED%'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0051 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
