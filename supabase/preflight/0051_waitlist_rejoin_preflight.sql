-- READ-ONLY preflight for 0051_waitlist_rejoin.sql — ONE SELECT statement; it
-- cannot change anything. Every row must show ok = true; the last row is the
-- verdict. Row 4 is informational.
with uq as (
  select c.conname
    from pg_constraint c
   where c.conrelid = 'public.waitlist'::regclass and c.contype = 'u'
     and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
           where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) = array['email', 'event_id']
)
, checks(n, check_name, ok) as (values
  (1, 'the old unique (event_id, email) constraint is still there (0051 not applied yet)', exists (select 1 from uq)),
  (2, 'index waitlist_one_active_per_user exists (keeps one active entry per account)', to_regclass('public.waitlist_one_active_per_user') is not null),
  (3, 'no insert policy on waitlist (all joins go through join_waitlist)',
      not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'waitlist' and cmd in ('INSERT', 'ALL'))),
  (4, '(informational) finished entries that currently block a re-join: '
      || (select count(*) from public.waitlist where status not in ('waiting', 'offered'))::text, true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0051' else 'VERDICT: STOP — do not apply 0051' end, bool_and(ok) from checks
order by n;
