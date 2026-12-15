// The "application approved" and "application not accepted" emails, shared by
// send-approval-email (an admin's immediate send or Resend) and
// send-notification-emails (the outbox drain, which sends the rows that
// 0052_application_decision_emails.sql queues for every decision).
//
// Both senders follow the same steps: claim the application_notifications
// row (claim_application_email — only one sender holds it at a time, so the
// browser and the drain can never both send it), build the email from the
// database (never from anything the client sent), send, then record sent or
// failed on the row. The recipient is always the applicant's authenticated
// account email, never the address typed into the application form.
import { sendEmail } from './email.ts';

export const APPLICATION_EMAIL_TYPE = 'application.decision_email';
export const applicationEmailNotificationId = (dedupeKey: string | null | undefined) =>
  String(dedupeKey ?? '').slice(APPLICATION_EMAIL_TYPE.length + 1);

export const APPLICATION_TABLES = ['collaborations', 'crew_applications', 'artists'];
export const APPLICATION_KINDS = ['approval', 'rejection'];

const ROLE_META: Record<string, { label: string; loginPath: string }> = {
  vendor: { label: 'Vendor', loginPath: '/join/login' },
  sponsor: { label: 'Sponsor', loginPath: '/join/login' },
  venue_host: { label: 'Venue / Host', loginPath: '/join/login' },
  crew: { label: 'Crew', loginPath: '/join/login' },
  volunteer: { label: 'Volunteer', loginPath: '/join/login' },
  artist: { label: 'Artist', loginPath: '/artist/login' },
};

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function frame(heading: string, inner: string) {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background-color:#11100C;font-family:Georgia,'Times New Roman',serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#11100C;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" style="max-width:520px;background-color:#EDE0C0;border:4px solid #11100C;">
            <tr>
              <td style="padding:28px 32px 16px 32px;border-bottom:2px solid #11100C;">
                <p style="margin:0;font-family:Courier,monospace;font-size:11px;font-weight:bold;letter-spacing:3px;color:#8B2E00;text-transform:uppercase;">✦ TANGY SESSIONS</p>
                <h1 style="margin:6px 0 0 0;font-size:26px;color:#11100C;text-transform:uppercase;">${esc(heading)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px;color:#11100C;">
${inner}
                <p style="margin:26px 0 0 0;font-size:13px;line-height:1.6;color:#4A2E1A;">
                  Warmly,<br />Tangy Sessions
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 24px 32px;border-top:1px solid rgba(17,16,12,0.2);">
                <p style="margin:0;font-family:Courier,monospace;font-size:9px;color:rgba(17,16,12,0.5);text-transform:uppercase;letter-spacing:1px;">
                  Tangy Sessions · Hyderabad
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

const button = (url: string, label: string) => `                <table role="presentation" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="background-color:#8B2E00;">
                      <a href="${esc(url)}" style="display:inline-block;padding:14px 28px;font-family:Courier,monospace;font-size:12px;font-weight:bold;letter-spacing:2px;color:#E7D5A4;text-decoration:none;text-transform:uppercase;">
                        ${esc(label)} →
                      </a>
                    </td>
                  </tr>
                </table>`;

export function approvalEmail({ name, roleLabel, portalUrl }: { name: string; roleLabel: string; portalUrl: string }) {
  const html = frame('Application Approved', `
                <p style="margin:0 0 14px 0;font-size:15px;">Hi ${esc(name)},</p>
                <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;">
                  Good news — your <strong>${esc(roleLabel)}</strong> application has been approved. Welcome to Tangy.
                </p>
                <p style="margin:0 0 22px 0;font-size:14px;line-height:1.6;">
                  Your Tangy portal is now available. Log in with the account you applied with to reach your
                  ${esc(roleLabel)} dashboard.
                </p>
${button(portalUrl, 'Open Your Tangy Portal')}`);
  return {
    subject: `You're officially part of Tangy — ${roleLabel} Application Approved`,
    html,
    text: `Hi ${name},\n\nGood news — your ${roleLabel} application has been approved. Welcome to Tangy.\n\nLog in with the account you applied with to reach your ${roleLabel} dashboard:\n${portalUrl}\n\nWarmly,\nTangy Sessions`,
  };
}

export function rejectionEmail({ name, roleLabel, reason, siteUrl }: { name: string; roleLabel: string; reason?: string | null; siteUrl: string }) {
  const note = (reason ?? '').trim();
  const html = frame('Your Application', `
                <p style="margin:0 0 14px 0;font-size:15px;">Hi ${esc(name)},</p>
                <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;">
                  Thank you for applying to join Tangy as a <strong>${esc(roleLabel)}</strong>, and for the time you put into it.
                  We've reviewed your application and aren't able to take it forward this time.
                </p>
${note ? `                <p style="margin:0 0 6px 0;font-family:Courier,monospace;font-size:11px;font-weight:bold;letter-spacing:2px;color:#8B2E00;text-transform:uppercase;">A note from the team</p>
                <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;white-space:pre-line;border-left:3px solid #8B2E00;padding-left:12px;">${esc(note)}</p>
` : ''}                <p style="margin:0 0 22px 0;font-size:14px;line-height:1.6;">
                  This isn't a closed door — you're welcome to apply again in future, and we'd love to see you at a session.
                </p>
${button(siteUrl, 'Visit Tangy Sessions')}`);
  return {
    subject: `Update on your Tangy ${roleLabel} application`,
    html,
    text: `Hi ${name},\n\nThank you for applying to join Tangy as a ${roleLabel}. We've reviewed your application and aren't able to take it forward this time.${note ? `\n\nA note from the team:\n${note}` : ''}\n\nYou're welcome to apply again in future, and we'd love to see you at a session: ${siteUrl}\n\nWarmly,\nTangy Sessions`,
  };
}

// Sends the email for one application_notifications row. Returns:
//   { result: 'sent' }                     sent and recorded
//   { result: 'already_sent' | 'in_progress' | 'not_found' }   nothing done
//   { result: 'failed', error }            recorded as failed on the row
// deno-lint-ignore no-explicit-any
export async function deliverApplicationEmail(admin: any, notificationId: string, { force = false, siteUrl }: { force?: boolean; siteUrl: string }):
  Promise<{ result: 'sent' | 'already_sent' | 'in_progress' | 'not_found' | 'failed'; error?: string }> {
  const { data: claim, error: claimError } = await admin.rpc('claim_application_email', { p_id: notificationId, p_force: force });
  if (claimError) return { result: 'failed', error: 'Could not reach the database.' };
  if (claim !== 'claimed') return { result: claim };

  const fail = async (error: string) => {
    await admin.from('application_notifications').update({ status: 'failed', error }).eq('id', notificationId);
    return { result: 'failed' as const, error };
  };

  const { data: notif } = await admin.from('application_notifications').select('*').eq('id', notificationId).maybeSingle();
  if (!notif || !APPLICATION_TABLES.includes(notif.source_table)) return fail('Application not found.');
  const { data: application } = await admin.from(notif.source_table).select('*').eq('id', notif.source_id).maybeSingle();
  if (!application) return fail('Application not found.');

  const roleKey = notif.source_table === 'artists' ? 'artist' : (notif.source_table === 'crew_applications' ? application.category : application.type);
  const meta = ROLE_META[roleKey];
  if (!meta) return fail('Unknown application role.');

  const { data: profile } = application.user_id
    ? await admin.from('profiles').select('email, full_name').eq('id', application.user_id).maybeSingle()
    : { data: null };
  const to = profile?.email;
  if (!to) return fail('No linked account email on file.');
  const name = profile?.full_name || application.name || application.business_name || 'there';

  const content = notif.notification_type === 'rejection'
    ? rejectionEmail({ name, roleLabel: meta.label, reason: application.decision_reason, siteUrl })
    : approvalEmail({ name, roleLabel: meta.label, portalUrl: `${siteUrl}${meta.loginPath}` });
  const sent = await sendEmail({ to, ...content });
  if (!sent.ok) return fail(sent.error || 'Email delivery failed.');

  await admin.from('application_notifications').update({ status: 'sent', sent_at: new Date().toISOString(), error: null }).eq('id', notificationId);
  return { result: 'sent' };
}
