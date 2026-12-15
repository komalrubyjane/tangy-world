-- REVERSE of 0053_archive_entries.sql — run by hand only. Drops the
-- archive_entries table and everything on it. The public archive pages then
-- show their "being written" notes (the old hard-coded copy is gone from the
-- frontend too). If the team has published or written entries since 0053,
-- this script STOPS: export them first, then remove the check deliberately.

begin;

do $$
begin
  if to_regclass('public.archive_entries') is null then
    raise notice '0053 is not applied; nothing to do.';
    return;
  end if;
  if exists (select 1 from public.archive_entries where status <> 'draft' or created_by is not null or updated_by is not null) then
    raise exception 'STOP: archive entries have been published or edited since 0053. Export them first (select * from archive_entries). Nothing was changed.';
  end if;
end $$;

drop table if exists public.archive_entries;   -- policies, triggers and the index go with it

commit;
