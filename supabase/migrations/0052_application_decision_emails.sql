-- 0052 — Approval and rejection emails are queued by the server (audit L-17).
--
-- Problem: the approval email was sent only by the admin's browser calling
-- send-approval-email after the approve RPC returned. If that tab closed, lost
-- its connection or the call failed, the applicant was approved but never
-- told (the row in application_notifications just stayed 'pending'). Rejected
-- applicants were never emailed at all; they have no portal, so the in-app
-- notice from notify_on_application_decision (0018) never reaches them.
--
-- Fix:
--   1. Rejections are recorded too: notify_on_application_decision (0018,
--      unchanged otherwise) adds an application_notifications row of type
--      'rejection' when an application with a linked account is rejected.
--   2. Every new application_notifications row (approval or rejection) queues
--      one email_outbox row of type 'application.decision_email'
--      (dedupe_key = 'application.decision_email:<row id>'), unless the
--      admin setting for that kind of email is off. The outbox drain
--      (send-notification-emails) renders and sends it, retrying failures.
--      Only applicants with a linked, active account are emailed — never the
--      address typed into the application form (same rule as before).
--   3. claim_application_email(id, force) lets exactly one sender at a time
--      (the drain, or the admin's browser via send-approval-email for an
--      immediate send) take a row, so the two can never both send it.
--      application_notifications gains the status 'sending' for this.
--   4. New setting notifications.send_rejection_emails (default on), next to
--      the existing notifications.send_approval_emails.
-- No existing row is changed and nothing already pending is re-queued.

begin;

do $$
begin
  if to_regclass('public.application_notifications') is null
     or to_regclass('public.email_outbox') is null
     or to_regprocedure('public.notify(uuid,text,text,text,text,uuid,text)') is null
     or to_regprocedure('public.portal_path(user_role)') is null
     or not exists (select 1 from pg_trigger where tgname = 'artists_decision_notify') then
    raise exception 'STOP: 0052 expects application_notifications (0015), email_outbox/notify (0020/0025), portal_path and the 0018 decision triggers.';
  end if;
end $$;

-- 1. 'sending' status ---------------------------------------------------------
alter table application_notifications drop constraint if exists application_notifications_status_check;
alter table application_notifications add constraint application_notifications_status_check
  check (status in ('pending', 'sending', 'sent', 'failed'));

-- 2. Setting -------------------------------------------------------------------
insert into system_settings (key, value, value_type, category, label, description, exposed)
values ('notifications.send_rejection_emails', 'true', 'boolean', 'Notifications', 'Send rejection emails',
        'Automatically email applicants when their application is not accepted, including the reason you give.', true)
on conflict (key) do nothing;

create or replace function application_email_enabled(p_kind text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select (value #>> '{}')::boolean from system_settings
                    where key = case p_kind when 'rejection' then 'notifications.send_rejection_emails'
                                            else 'notifications.send_approval_emails' end), true);
$$;
revoke execute on function application_email_enabled(text) from public, anon, authenticated;
grant execute on function application_email_enabled(text) to service_role;

-- 3. Queue an email for each new decision row ----------------------------------
create or replace function queue_application_email()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
  v_email text;
begin
  if new.status <> 'pending' or not application_email_enabled(new.notification_type) then
    return new;
  end if;
  v_user := case new.source_table
    when 'collaborations'    then (select user_id from collaborations where id = new.source_id)
    when 'crew_applications' then (select user_id from crew_applications where id = new.source_id)
    when 'artists'           then (select user_id from artists where id = new.source_id)
  end;
  select email into v_email from profiles where id = v_user and is_active;
  if v_email is null then
    return new;   -- nobody to email; send-approval-email reports this if an admin tries
  end if;
  insert into email_outbox (user_id, to_email, notification_type, subject, dedupe_key)
  values (v_user, v_email, 'application.decision_email',
          case new.notification_type when 'rejection' then 'Update on your Tangy application'
                                     else 'Your Tangy application is approved' end,
          'application.decision_email:' || new.id)
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;
revoke execute on function queue_application_email() from public, anon, authenticated;

drop trigger if exists application_notifications_queue_email on application_notifications;
create trigger application_notifications_queue_email after insert on application_notifications
  for each row execute function queue_application_email();

-- 4. Record rejections (0018's function plus the rejection row) ----------------
create or replace function notify_on_application_decision()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_role user_role;
  v_label text;
begin
  if new.user_id is null or new.status = old.status or new.status not in ('approved', 'rejected') then
    return new;
  end if;
  if new.status = 'rejected' then
    insert into application_notifications (source_table, source_id, notification_type)
    values (tg_table_name, new.id, 'rejection')
    on conflict (source_table, source_id, notification_type) do nothing;
  end if;
  if tg_table_name = 'artists' then
    if new.status = 'approved' then return new; end if; -- handled in approve_artist_application
    v_label := 'artist';
  elsif tg_table_name = 'collaborations' then
    v_label := replace(new.type::text, '_', ' ');
  else
    v_label := new.category;
  end if;
  select role into v_role from profiles where id = new.user_id;
  perform notify(new.user_id,
    case when new.status = 'approved' then 'application.approved' else 'application.rejected' end,
    case when new.status = 'approved' then 'Your ' || v_label || ' application is approved'
         else 'Update on your ' || v_label || ' application' end,
    case when new.status = 'rejected' then new.decision_reason end,
    portal_path(v_role));
  return new;
end;
$$;

-- 5. One sender at a time -------------------------------------------------------
-- Returns 'claimed' (the caller must send, then set status sent/failed),
-- 'already_sent', 'in_progress' (another sender holds it, under 10 minutes)
-- or 'not_found'. force = true also re-claims a row that was already sent
-- (the admin's Resend button).
create or replace function claim_application_email(p_id uuid, p_force boolean default false)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_status text;
begin
  update application_notifications set status = 'sending'
   where id = p_id
     and (status in ('pending', 'failed')
          or (status = 'sending' and updated_at < now() - interval '10 minutes')
          or (p_force and status = 'sent'))
  returning status into v_status;
  if found then
    return 'claimed';
  end if;
  select status into v_status from application_notifications where id = p_id;
  return case when v_status is null then 'not_found' when v_status = 'sent' then 'already_sent' else 'in_progress' end;
end;
$$;
revoke execute on function claim_application_email(uuid, boolean) from public, anon, authenticated;
grant execute on function claim_application_email(uuid, boolean) to service_role;

commit;
