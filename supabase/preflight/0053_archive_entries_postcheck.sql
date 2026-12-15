-- READ-ONLY check AFTER applying 0053_archive_entries.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'archive_entries exists with row level security on',
      coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.archive_entries')), false)),
  (2, 'five policies (public published, console read, create, edit, delete)',
      (select count(*) from pg_policies where schemaname = 'public' and tablename = 'archive_entries') = 5),
  (3, 'publish guard and audit triggers are attached',
      (select count(*) from pg_trigger where tgrelid = to_regclass('public.archive_entries')
        and tgname in ('archive_entries_guard', 'archive_entries_audit') and not tgisinternal) = 2),
  (4, 'visitors may read; every write policy is for signed-in users only (RLS blocks anon writes)',
      has_table_privilege('anon', 'public.archive_entries', 'select')
      and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'archive_entries'
                       and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') and roles <> array['authenticated']::name[])),
  (5, 'the imported copy is present (13 entries the first time)',
      (select count(*) from public.archive_entries where slug in (
        'first-stepwell-session-2016', 'taramati-expansion-2019', 'analog-tape-initiative-2022', 'thirty-sessions-archived-2025',
        'the-first-session-2016', 'bansilalpet-stepwell-restored-2019', 'the-archive-begins-2021', 'digital-passport-launches-2023',
        'vol-4-and-beyond-2026', 'concert-poster-vol-01', 'ticket-stub-09100', 'newspaper-press-feature', 'artist-liner-notes')) = 13),
  (6, '(informational) published entries visitors can see: '
      || (select count(*) from public.archive_entries where status = 'published' and published_at <= now())::text, true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0053 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see the failing rows' end, bool_and(ok) from checks
order by n;
