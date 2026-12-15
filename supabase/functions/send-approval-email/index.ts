// Sends an application decision email — "approved" or "not accepted" — right
// away, for an admin in the console (src/services/notificationService.js
// calls it after an approve/reject RPC succeeds, and for the Send / Resend
// button). The same email is also queued server-side for every decision
// (0052_application_decision_emails.sql) and sent by send-notification-emails,
// so a closed tab or a failed call here no longer means the applicant is
// never told. claim_application_email makes sure only one of the two sends.
//
// This function does NOT trust its caller: it re-verifies the caller is an
// active admin, and the shared module (_shared/applicationEmail.ts) re-reads
// the application and the applicant's account email itself, so a forged or
// stale request can't spoof a role, a name, an address or the reason text.
//
// Idempotency: one application_notifications row per (application, kind),
// created by the approval RPC or the rejection trigger. A row already 'sent'
// is not sent again unless `force: true` (the admin's Resend action).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';
import { activeRole } from '../_shared/caller.ts';
import { APPLICATION_KINDS, APPLICATION_TABLES, deliverApplicationEmail } from '../_shared/applicationEmail.ts';

Deno.serve(async (req) => {
  // Answers with this request's origin when it is allowed (_shared/cors.ts).
  const json = (body: unknown, status = 200) => jsonResponse(req, body, status);
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const siteUrl = (Deno.env.get('SITE_URL') ?? 'https://tangysessions.com').replace(/\/$/, '');

    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userError } = await authClient.auth.getUser();
    if (userError || !userData?.user) {
      return json({ error: 'Sign in required.' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Re-verify admin server-side — never trust that the caller reaching
    // this function already passed an admin check somewhere else. A
    // deactivated admin's session is still valid; their role no longer counts.
    const callerRole = await activeRole(admin, userData.user.id);
    if (callerRole === null || !['admin', 'super_admin'].includes(callerRole)) {
      return json({ error: 'Admin access required.' }, 403);
    }

    const { source_table, source_id, force, notification_type = 'approval' } = await req.json();
    if (!APPLICATION_TABLES.includes(source_table) || !source_id || !APPLICATION_KINDS.includes(notification_type)) {
      return json({ error: 'Invalid request.' }, 400);
    }

    const { data: notif, error: notifError } = await admin
      .from('application_notifications')
      .select('*')
      .eq('source_table', source_table)
      .eq('source_id', source_id)
      .eq('notification_type', notification_type)
      .maybeSingle();

    if (notifError || !notif) {
      // No row means the decision hasn't been recorded (or this application
      // has no linked account to email) — nothing to send.
      return json({ error: `No ${notification_type} email is waiting for this application.` }, 404);
    }

    const out = await deliverApplicationEmail(admin, notif.id, { force: !!force, siteUrl });
    if (out.result === 'sent') return json({ success: true });
    if (out.result === 'already_sent') return json({ success: true, already_sent: true });
    // Another sender (the queue) is sending it right now.
    if (out.result === 'in_progress') return json({ success: true, in_progress: true });
    if (out.result === 'not_found') return json({ error: `No ${notification_type} email is waiting for this application.` }, 404);
    // The decision itself already succeeded and is NOT rolled back — only the
    // row's status shows the delivery failure, so an admin can retry.
    return json({ success: false, error: out.error || 'Email delivery failed.' });
  } catch (err) {
    console.error('send-approval-email error', err instanceof Error ? err.message : 'unknown');
    return json({ error: 'Unexpected server error.' }, 500);
  }
});
