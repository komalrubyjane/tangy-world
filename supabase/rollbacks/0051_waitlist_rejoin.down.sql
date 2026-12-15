-- REVERSE of 0051_waitlist_rejoin.sql — run by hand only. Re-adds the 0001
-- unique (event_id, email) constraint, which re-opens M-15 (no re-joining
-- after leaving). It deletes nothing: if anyone has re-joined since 0051,
-- the constraint cannot be added and this script stops without changes.

begin;

do $$
begin
  if exists (select 1 from public.waitlist group by event_id, email having count(*) > 1) then
    raise exception 'STOP: some people have re-joined a waitlist since 0051, so the old constraint cannot be restored. Nothing was changed.';
  end if;
end $$;

alter table public.waitlist add constraint waitlist_event_id_email_key unique (event_id, email);

commit;
