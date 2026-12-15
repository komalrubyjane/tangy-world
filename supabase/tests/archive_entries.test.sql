-- Tangy Sessions — archive milestones and artefacts in the CMS (0053, audit M-10).
-- One transaction, rolled back at the end. Run: scripts/test-db.sh

\set ON_ERROR_STOP 1
\set QUIET 1
begin;

create schema tt;
create function tt.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tt.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
create function tt.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function tt.expect_error(p_sql text, p_pattern text, p_label text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL [%]: expected an error matching "%", but the statement succeeded', p_label, p_pattern;
exception when others then
  if sqlerrm like 'FAIL [%' then raise; end if;
  if sqlerrm not ilike p_pattern then
    raise exception 'FAIL [%]: expected error matching "%", got "%"', p_label, p_pattern, sqlerrm;
  end if;
  raise notice 'ok  %', p_label;
end $$;
create function tt.check(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then
    raise exception 'FAIL [%]', p_label;
  end if;
  raise notice 'ok  %', p_label;
end $$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

\echo '--- 1. The imported copy waits as drafts'
select tt.check((select count(*) from archive_entries where kind = 'milestone') = 9, 'nine imported milestones');
select tt.check((select count(*) from archive_entries where kind = 'artefact') = 4, 'four imported artefacts');
select tt.check(not exists (select 1 from archive_entries where status <> 'draft' or published_at is not null), 'every imported entry is an unpublished draft');

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000a501', 'admin@ar.tangy.test',  'authenticated', 'authenticated', '{"full_name":"Archive Admin"}'),
  ('00000000-0000-0000-0000-00000000a502', 'staff@ar.tangy.test',  'authenticated', 'authenticated', '{"full_name":"Archive Editor"}'),
  ('00000000-0000-0000-0000-00000000a503', 'patron@ar.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Patron"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000a501';
update profiles set role = 'staff' where id = '00000000-0000-0000-0000-00000000a502';

\echo '--- 2. Nobody outside the content team sees drafts or writes'
select tt.anon();
select tt.check((select count(*) from archive_entries) = 0, 'visitors cannot see drafts');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('x', 'milestone', 'X', 2020)$$, '%row-level security%', 'visitors cannot add entries');
select tt.login('00000000-0000-0000-0000-00000000a503');
select tt.check((select count(*) from archive_entries) = 0, 'a patron cannot see drafts');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('x', 'milestone', 'X', 2020)$$, '%row-level security%', 'a patron cannot add entries');
select tt.login('00000000-0000-0000-0000-00000000a502');
select tt.check((select count(*) from archive_entries) = 0, 'staff without content permissions cannot see drafts');

\echo '--- 3. A sessions editor without publish rights'
select tt.logout();
insert into role_permissions (role, permission) values
  ('staff', 'content.view'), ('staff', 'content.create'), ('staff', 'content.edit'), ('staff', 'content.manage_sessions');
select tt.login('00000000-0000-0000-0000-00000000a502');
select tt.check((select count(*) from archive_entries) = 13, 'the editor sees the drafts');
update archive_entries set details = 'Fourteen listeners, one violinist.' where slug = 'the-first-session-2016';
select tt.check((select details from archive_entries where slug = 'the-first-session-2016') = 'Fourteen listeners, one violinist.', 'the editor can correct a draft');
insert into archive_entries (slug, kind, title, year, details) values ('new-venue-2024', 'milestone', 'A new venue', 2024, 'Draft text');
select tt.check((select created_by = '00000000-0000-0000-0000-00000000a502' from archive_entries where slug = 'new-venue-2024'), 'the author is recorded');
select tt.expect_error($$update archive_entries set status = 'published' where slug = 'new-venue-2024'$$, '%permission to publish%', 'the editor cannot publish');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year, status) values ('sneaky', 'milestone', 'Sneaky', 2024, 'published')$$, '%permission to publish%', 'the editor cannot publish on create');
delete from archive_entries where slug = 'new-venue-2024';
select tt.logout();
select tt.check(exists (select 1 from archive_entries where slug = 'new-venue-2024'), 'without content.delete the editor cannot delete');

\echo '--- 4. An admin publishes; visitors see only what is live'
select tt.login('00000000-0000-0000-0000-00000000a501');
update archive_entries set status = 'published' where slug in ('the-first-session-2016', 'concert-poster-vol-01');
insert into archive_entries (slug, kind, title, year, details, status, published_at)
  values ('next-year-2027', 'milestone', 'Next year', 2027, 'Scheduled', 'published', now() + interval '1 day');
select tt.check((select count(*) from archive_entries where status = 'published' and published_at <= now()) = 2, 'publishing stamps published_at');
select tt.anon();
select tt.check((select count(*) from archive_entries) = 2, 'visitors see the two published entries only');
select tt.check(not exists (select 1 from archive_entries where slug = 'next-year-2027'), 'a scheduled entry stays hidden until its time');
select tt.check((select count(*) from archive_entries where kind = 'artefact') = 1, 'one artefact is public');
select tt.login('00000000-0000-0000-0000-00000000a501');
update archive_entries set status = 'archived' where slug = 'concert-poster-vol-01';
select tt.anon();
select tt.check(not exists (select 1 from archive_entries where slug = 'concert-poster-vol-01'), 'archiving takes an entry off the site');
select tt.login('00000000-0000-0000-0000-00000000a501');
delete from archive_entries where slug = 'new-venue-2024';
select tt.check(not exists (select 1 from archive_entries where slug = 'new-venue-2024'), 'an admin can delete');

\echo '--- 5. Bad data is refused'
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('Bad Slug!', 'milestone', 'X', 2020)$$, '%check constraint%', 'slugs must be url-safe');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('the-first-session-2016', 'milestone', 'Dup', 2020)$$, '%duplicate key%', 'slugs are unique');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('odd', 'rumour', 'X', 2020)$$, '%check constraint%', 'kind is milestone or artefact');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('blank', 'milestone', '   ', 2020)$$, '%check constraint%', 'titles cannot be blank');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year) values ('old', 'milestone', 'X', 1066)$$, '%check constraint%', 'years must be plausible');
select tt.expect_error($$insert into archive_entries (slug, kind, title, year, image_url) values ('js', 'artefact', 'X', 2020, 'javascript:alert(1)')$$, '%check constraint%', 'image URLs must be site paths or https');

select tt.logout();
select tt.check(exists (select 1 from audit_logs where resource_type = 'archive_entry'), 'archive changes are audited');

\echo ''
\echo 'ALL ARCHIVE ENTRIES DATABASE TESTS PASSED'
rollback;
