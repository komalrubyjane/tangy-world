-- Tangy Sessions — re-joining a waitlist after leaving it (0051, audit M-15).
-- One transaction, rolled back at the end. Run: scripts/test-db.sh

\set ON_ERROR_STOP 1
\set QUIET 1
begin;

delete from bookings; delete from waitlist; delete from notifications; delete from email_outbox;
delete from events; delete from auth.users;

create schema tt;
create function tt.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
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
create function tt.rows(p_user uuid) returns bigint language sql security definer as $$
  select count(*) from waitlist where user_id = p_user;
$$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000c500', 'admin@rj.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Mira Manager"}'),
  ('00000000-0000-0000-0000-00000000c501', 'ana@rj.tangy.test',   'authenticated', 'authenticated', '{"full_name":"Ana"}'),
  ('00000000-0000-0000-0000-00000000c509', 'buyer@rj.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Buyer"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000c500';

insert into events (id, slug, name, event_date, venue, capacity, price, status, booking_max_quantity) values
  ('00000000-0000-0000-0000-00000000c601', 'rj-night', 'Rejoin Night', current_date + 5, 'Stepwell', 2, 1000, 'on-sale', 4);

-- The buyer fills the session, so the waitlist is open.
select create_pending_booking('00000000-0000-0000-0000-00000000c509', '00000000-0000-0000-0000-00000000c601', 'RJ-B1', 'Buyer', 'buyer@rj.tangy.test', null,
       2, 1, 'gen', 'order_RJ-B1', array['Guest 1', 'Guest 2'], '{}'::jsonb);

\echo '--- Leave and join again'
select tt.login('00000000-0000-0000-0000-00000000c501');
select tt.check((select (join_waitlist('00000000-0000-0000-0000-00000000c601', 1) ->> 'position')::int = 1), 'Ana joins — position 1');
select leave_waitlist('00000000-0000-0000-0000-00000000c601');
select tt.check((select (join_waitlist('00000000-0000-0000-0000-00000000c601', 2) ->> 'position')::int = 1), 'Ana can join again after leaving (M-15)');
select tt.expect_error($$select join_waitlist('00000000-0000-0000-0000-00000000c601', 1)$$, '%ALREADY_WAITLISTED%', 'a second active entry is still refused');
select tt.logout();

\echo '--- Removed by an admin, then join again'
select tt.login('00000000-0000-0000-0000-00000000c500');
select admin_remove_waitlist_entry((select id from waitlist where user_id = '00000000-0000-0000-0000-00000000c501' and status = 'waiting'), 'duplicate');
select tt.login('00000000-0000-0000-0000-00000000c501');
select tt.check((select (join_waitlist('00000000-0000-0000-0000-00000000c601', 1) ->> 'status') = 'waiting'), 'Ana can join again after an admin removed her entry');
select tt.logout();
select tt.check(tt.rows('00000000-0000-0000-0000-00000000c501') = 3
  and (select count(*) = 1 from waitlist where user_id = '00000000-0000-0000-0000-00000000c501' and status in ('waiting', 'offered')),
  'history is kept: 3 entries, exactly one active');

\echo ''
\echo 'ALL WAITLIST REJOIN DATABASE TESTS PASSED'
rollback;
