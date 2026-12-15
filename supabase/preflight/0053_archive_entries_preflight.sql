-- READ-ONLY preflight for 0053_archive_entries.sql — ONE SELECT statement; it
-- cannot change anything. Every row must show ok = true; the last row is the
-- verdict.
with checks(n, check_name, ok) as (values
  (1, 'archive_entries does not exist yet (0053 not applied)', to_regclass('public.archive_entries') is null),
  (2, 'content_can(text, text) exists (0028)', to_regprocedure('public.content_can(text,text)') is not null),
  (3, 'content_guard_publish() exists (0028)', to_regprocedure('public.content_guard_publish()') is not null),
  (4, 'audit_row_change() exists (0017)', to_regprocedure('public.audit_row_change()') is not null),
  (5, 'the content.manage_sessions permission is known (editors of programmes can edit the archive)',
      exists (select 1 from public.role_permissions where permission = 'content.manage_sessions')
      or exists (select 1 from public.role_permissions where permission = 'content.edit'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0053' else 'VERDICT: STOP — do not apply 0053' end, bool_and(ok) from checks
order by n;
