-- 0051 — A patron can join a session's waitlist again after leaving it (M-15).
--
-- Problem: 0001 created waitlist with `unique (event_id, email)`. Since 0027,
-- one ACTIVE entry per account is enforced by join_waitlist's
-- ALREADY_WAITLISTED check and the partial unique index
-- waitlist_one_active_per_user (status in ('waiting','offered')). The old
-- constraint was never dropped, so anyone whose entry ended — left, offer
-- expired, skipped by an admin, or converted and later cancelled — got a raw
-- "duplicate key" error when joining again.
--
-- Fix: drop that unique constraint (whatever its generated name) and nothing
-- else. Direct inserts have been closed by RLS since 0027, so every new row
-- goes through join_waitlist, which still refuses a second active entry.
-- No function, policy or data changes.

begin;

do $$
declare
  v_name text;
begin
  if to_regclass('public.waitlist_one_active_per_user') is null then
    raise exception 'STOP: 0051 expects the 0027 index waitlist_one_active_per_user (one active entry per account).';
  end if;

  for v_name in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.waitlist'::regclass
       and c.contype = 'u'
       and (select array_agg(a.attname::text order by a.attname)
              from pg_attribute a
             where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) = array['email', 'event_id']
  loop
    execute format('alter table public.waitlist drop constraint %I', v_name);
    raise notice '0051: dropped %', v_name;
  end loop;
end $$;

commit;
