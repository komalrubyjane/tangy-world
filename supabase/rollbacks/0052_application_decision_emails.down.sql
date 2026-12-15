-- REVERSE of 0052_application_decision_emails.sql — run by hand only.
-- Approval emails go back to being sent only from the admin's browser, and
-- rejected applicants are no longer emailed (re-opens L-17).
--
-- It removes the queue trigger and the 0052 functions and restores
-- notify_on_application_decision exactly as 0018 defined it. Data is kept:
-- 'rejection' rows stay in application_notifications, queued emails already
-- in email_outbox are marked 'skipped' (so the drain, which no longer knows
-- them after the Edge Functions are rolled back, does not retry them), any
-- row left 'sending' goes back to 'failed', and the setting
-- notifications.send_rejection_emails is removed.
--
-- Roll back the Edge Functions (send-approval-email, send-notification-emails,
-- _shared/applicationEmail.ts) together with this script.

begin;

drop trigger if exists application_notifications_queue_email on application_notifications;
drop function if exists queue_application_email();
drop function if exists claim_application_email(uuid, boolean);
drop function if exists application_email_enabled(text);

update email_outbox set status = 'skipped', locked_at = null, last_error = 'Rolled back (0052).'
 where notification_type = 'application.decision_email' and status in ('queued', 'sending');
update application_notifications set status = 'failed', error = coalesce(error, 'Rolled back (0052) while sending.')
 where status = 'sending';

alter table application_notifications drop constraint if exists application_notifications_status_check;
alter table application_notifications add constraint application_notifications_status_check
  check (status in ('pending', 'sent', 'failed'));

delete from system_settings where key = 'notifications.send_rejection_emails';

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

commit;
