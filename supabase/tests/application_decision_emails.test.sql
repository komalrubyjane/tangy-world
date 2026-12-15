-- Tangy Sessions — approval and rejection emails are queued by the server
-- (0052, audit L-17). One transaction, rolled back at the end.
-- Run: scripts/test-db.sh

\set ON_ERROR_STOP 1
\set QUIET 1
begin;

delete from application_notifications; delete from email_outbox; delete from notifications;
delete from collaborations; delete from crew_applications; delete from artists; delete from auth.users;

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
-- Outbox rows for one application's decision email, read as the superuser.
create function tt.queued(p_source uuid, p_kind text) returns bigint language sql security definer as $$
  select count(*) from email_outbox o join application_notifications n on o.dedupe_key = 'application.decision_email:' || n.id
   where n.source_id = p_source and n.notification_type = p_kind and o.notification_type = 'application.decision_email';
$$;
create function tt.note(p_source uuid, p_kind text) returns text language sql security definer as $$
  select status from application_notifications where source_id = p_source and notification_type = p_kind;
$$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000e500', 'admin@ae.tangy.test',  'authenticated', 'authenticated', '{"full_name":"Mira Manager"}'),
  ('00000000-0000-0000-0000-00000000e501', 'vendor@ae.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Vik"}'),
  ('00000000-0000-0000-0000-00000000e502', 'crew@ae.tangy.test',   'authenticated', 'authenticated', '{"full_name":"Cam"}'),
  ('00000000-0000-0000-0000-00000000e503', 'artist@ae.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Ravi"}'),
  ('00000000-0000-0000-0000-00000000e504', 'quiet@ae.tangy.test',  'authenticated', 'authenticated', '{"full_name":"Quinn"}'),
  ('00000000-0000-0000-0000-00000000e505', 'gone@ae.tangy.test',   'authenticated', 'authenticated', '{"full_name":"Gail"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000e500';
update profiles set is_active = false where id = '00000000-0000-0000-0000-00000000e505';

insert into collaborations (id, type, business_name, contact_name, email, user_id) values
  ('00000000-0000-0000-0000-00000000e601', 'vendor', 'Chai Cart', 'Vik', 'vendor@ae.tangy.test', '00000000-0000-0000-0000-00000000e501'),
  ('00000000-0000-0000-0000-00000000e602', 'sponsor', 'No Account Co', 'Nia', 'typed@elsewhere.test', null),
  ('00000000-0000-0000-0000-00000000e603', 'vendor', 'Quiet Stall', 'Quinn', 'quiet@ae.tangy.test', '00000000-0000-0000-0000-00000000e504'),
  ('00000000-0000-0000-0000-00000000e604', 'vendor', 'Gone Stall', 'Gail', 'gone@ae.tangy.test', '00000000-0000-0000-0000-00000000e505');
insert into crew_applications (id, name, email, role_interest, category, user_id) values
  ('00000000-0000-0000-0000-00000000e611', 'Cam Crew', 'crew@ae.tangy.test', 'Sound', 'crew', '00000000-0000-0000-0000-00000000e502');
insert into artists (id, user_id, name, email, status) values
  ('00000000-0000-0000-0000-00000000e621', '00000000-0000-0000-0000-00000000e503', 'Ravi Strings', 'artist@ae.tangy.test', 'pending');

\echo '--- 1. Approval is queued on the server'
select tt.login('00000000-0000-0000-0000-00000000e500');
select approve_collaboration('00000000-0000-0000-0000-00000000e601', null);
select tt.logout();
select tt.check(tt.note('00000000-0000-0000-0000-00000000e601', 'approval') = 'pending', 'approval records a pending approval email (unchanged)');
select tt.check(tt.queued('00000000-0000-0000-0000-00000000e601', 'approval') = 1, 'and queues exactly one outbox email for it');
select tt.check((select to_email = 'vendor@ae.tangy.test' and user_id = '00000000-0000-0000-0000-00000000e501' and status = 'queued'
                   from email_outbox where notification_type = 'application.decision_email'), 'addressed to the applicant''s account email, ready for the drain');

\echo '--- 2. Rejection is recorded and queued, for every application kind'
select tt.login('00000000-0000-0000-0000-00000000e500');
select reject_crew_application('00000000-0000-0000-0000-00000000e611', 'No sound roles open this season');
select reject_artist_application('00000000-0000-0000-0000-00000000e621', 'Not the right fit this season.');
select tt.logout();
select tt.check(tt.note('00000000-0000-0000-0000-00000000e611', 'rejection') = 'pending' and tt.queued('00000000-0000-0000-0000-00000000e611', 'rejection') = 1,
  'crew rejection: recorded and queued');
select tt.check(tt.note('00000000-0000-0000-0000-00000000e621', 'rejection') = 'pending' and tt.queued('00000000-0000-0000-0000-00000000e621', 'rejection') = 1,
  'artist rejection: recorded and queued');
select tt.check((select count(*) = 1 from notifications where user_id = '00000000-0000-0000-0000-00000000e502' and type = 'application.rejected'),
  'the in-app rejection notice is still sent (0018 behaviour kept)');
select tt.check(tt.note('00000000-0000-0000-0000-00000000e621', 'approval') is null, 'a rejection never creates an approval email');

\echo '--- 3. Nobody to email'
select tt.login('00000000-0000-0000-0000-00000000e500');
select reject_collaboration('00000000-0000-0000-0000-00000000e602', 'Out of scope');
select reject_collaboration('00000000-0000-0000-0000-00000000e604', 'Out of scope');
select tt.logout();
select tt.check(tt.note('00000000-0000-0000-0000-00000000e602', 'rejection') is null and tt.queued('00000000-0000-0000-0000-00000000e602', 'rejection') = 0,
  'no linked account: no email — the typed address is never used');
select tt.check(tt.note('00000000-0000-0000-0000-00000000e604', 'rejection') = 'pending' and tt.queued('00000000-0000-0000-0000-00000000e604', 'rejection') = 0,
  'deactivated account: recorded, but nothing is queued');

\echo '--- 4. The setting is respected'
update system_settings set value = 'false'::jsonb where key = 'notifications.send_rejection_emails';
select tt.login('00000000-0000-0000-0000-00000000e500');
select reject_collaboration('00000000-0000-0000-0000-00000000e603', 'Full this season');
select tt.logout();
select tt.check(tt.note('00000000-0000-0000-0000-00000000e603', 'rejection') = 'pending' and tt.queued('00000000-0000-0000-0000-00000000e603', 'rejection') = 0,
  'rejection emails switched off: recorded (an admin can still send it), nothing queued');
select tt.check(exists (select 1 from system_settings where key = 'notifications.send_rejection_emails' and exposed), 'the new setting is shown in Settings');

\echo '--- 5. Only one sender at a time'
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e601')) = 'claimed', 'the first sender claims it');
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e601')) = 'in_progress', 'a second sender is turned away while it is being sent');
update application_notifications set status = 'sent', sent_at = now() where source_id = '00000000-0000-0000-0000-00000000e601';
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e601')) = 'already_sent', 'once sent, it is not sent again');
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e601'), true) = 'claimed', 'except by an explicit Resend (force)');
update application_notifications set status = 'failed' where source_id = '00000000-0000-0000-0000-00000000e611';
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e611')) = 'claimed', 'a failed email can be retried');
alter table application_notifications disable trigger application_notifications_set_updated_at;  -- let the test backdate it
update application_notifications set updated_at = now() - interval '11 minutes' where source_id = '00000000-0000-0000-0000-00000000e611';
alter table application_notifications enable trigger application_notifications_set_updated_at;
select tt.check(claim_application_email((select id from application_notifications where source_id = '00000000-0000-0000-0000-00000000e611')) = 'claimed', 'a send abandoned over 10 minutes ago can be taken over');
select tt.check(claim_application_email('00000000-0000-0000-0000-000000000000') = 'not_found', 'unknown row: not_found');

\echo '--- 6. Locked down'
select tt.login('00000000-0000-0000-0000-00000000e500');
select tt.expect_error($$select claim_application_email((select id from application_notifications limit 1))$$, '%permission denied%', 'not even an admin session can claim (service role only)');
select tt.login('00000000-0000-0000-0000-00000000e501');
select tt.expect_error($$select application_email_enabled('approval')$$, '%permission denied%', 'the setting helper is not callable by users');
select tt.logout();

\echo ''
\echo 'ALL APPLICATION DECISION EMAIL DATABASE TESTS PASSED'
rollback;
