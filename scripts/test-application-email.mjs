// Application decision emails (approved / not accepted), end to end through
// the real Edge Function handlers (send-approval-email for an admin's
// immediate send or Resend, send-notification-emails for the queue that 0052
// fills) under Node: Deno is shimmed, supabase-js is an in-memory database
// that reproduces claim_application_email, claim_email_batch and
// complete_email (the real SQL is checked in
// supabase/tests/application_decision_emails.test.sql), and Resend is a
// stubbed fetch whose sent mail is recorded.
// Run: node scripts/test-application-email.mjs
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('https://esm.sh/@supabase/supabase-js'))
    return { shortCircuit: true, url: 'data:text/javascript,export const createClient = (...a) => globalThis.__createClient(...a);' };
  if (specifier.startsWith('https://esm.sh/qrcode'))
    return { shortCircuit: true, url: 'data:text/javascript,export default { toDataURL: async (t) => "data:image/png;base64," + btoa(t) };' };
  return next(specifier, context);
}`));

const CRON = 'cron_secret_local_0123';
const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon-test', SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
  RESEND_API_KEY: 're_test', CRON_SECRET: CRON, SITE_URL: 'https://tangy.example' };
const handlers = {};
let loading = null;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handlers[loading] = h; } };

// ---------------------------------------------------------------- database
const db = {};
const mail = [];
let resendFails = false;
const reset = () => { mail.length = 0; resendFails = false; return Object.assign(db, {
  profiles: [
    { id: 'u-admin', email: 'admin@tangy.test', full_name: 'Ada', role: 'admin', is_active: true },
    { id: 'u-vendor', email: 'vendor@account.test', full_name: 'Vik <b>Chai</b>', role: 'vendor', is_active: true },
    { id: 'u-crew', email: 'crew@account.test', full_name: 'Cam', role: 'user', is_active: true },
  ],
  collaborations: [{ id: 'co-1', type: 'vendor', user_id: 'u-vendor', email: 'typed@elsewhere.test', business_name: 'Chai Cart', status: 'approved' }],
  crew_applications: [{ id: 'cr-1', category: 'crew', user_id: 'u-crew', email: 'typed2@elsewhere.test', name: 'Cam',
    status: 'rejected', decision_reason: 'No sound roles open this season. <img src=x onerror=alert(1)>' }],
  artists: [],
  application_notifications: [
    { id: 'n-ap', source_table: 'collaborations', source_id: 'co-1', notification_type: 'approval', status: 'pending' },
    { id: 'n-rj', source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection', status: 'pending' },
  ],
  email_outbox: [],
}); };
// The rows 0052's trigger queues for the two decisions above.
const queue = () => {
  for (const n of db.application_notifications) {
    db.email_outbox.push({ id: `o-${n.id}`, notification_type: 'application.decision_email', dedupe_key: `application.decision_email:${n.id}`,
      to_email: 'ignored@outbox.test', subject: 'x', status: 'queued', attempts: 0 });
  }
};

const query = (table) => {
  const filters = [];
  const rows = () => db[table].filter((r) => filters.every(([c, v]) => r[c] === v));
  const q = {
    eq: (c, v) => { filters.push([c, v]); return q; },
    single: async () => { const r = rows(); return r.length === 1 ? { data: { ...r[0] }, error: null } : { data: null, error: { code: 'PGRST116' } }; },
    maybeSingle: async () => { const r = rows(); return { data: r[0] ? { ...r[0] } : null, error: null }; },
  };
  return q;
};
const rpc = {
  claim_application_email: ({ p_id, p_force }) => {
    const n = db.application_notifications.find((x) => x.id === p_id);
    if (!n) return 'not_found';
    if (['pending', 'failed'].includes(n.status) || (p_force && n.status === 'sent')) { n.status = 'sending'; return 'claimed'; }
    return n.status === 'sent' ? 'already_sent' : 'in_progress';
  },
  claim_email_batch: ({ p_limit }) => {
    const picked = db.email_outbox.filter((o) => o.status === 'queued' && o.attempts < 5).slice(0, p_limit);
    for (const o of picked) Object.assign(o, { status: 'sending', attempts: o.attempts + 1 });
    return picked.map((o) => ({ ...o }));
  },
  complete_email: ({ p_id, p_ok, p_error }) => {
    const o = db.email_outbox.find((x) => x.id === p_id);
    Object.assign(o, { status: p_ok ? 'sent' : o.attempts >= 5 ? 'failed' : 'queued', last_error: p_error ?? null });
    return null;
  },
};
globalThis.__createClient = (_url, key, opts) => ({
  auth: {
    getUser: async () => {
      const token = (opts?.global?.headers?.Authorization || '').replace('Bearer ', '');
      const p = db.profiles.find((x) => `tok-${x.id}` === token);
      return p ? { data: { user: { id: p.id, email: p.email } }, error: null } : { data: { user: null }, error: { message: 'invalid' } };
    },
  },
  rpc: async (name, args) => (key === env.SUPABASE_SERVICE_ROLE_KEY
    ? { data: rpc[name](args), error: null } : { data: null, error: { code: '42501', message: 'permission denied' } }),
  from: (table) => ({
    select: () => query(table),
    update: (patch) => {
      const filters = [];
      const chain = {
        eq: (c, v) => { filters.push([c, v]); return chain; },
        then: (ok, ko) => { for (const r of db[table]) if (filters.every(([c, v]) => r[c] === v)) Object.assign(r, patch); return Promise.resolve({ error: null }).then(ok, ko); },
      };
      return chain;
    },
  }),
});

// ---------------------------------------------------------------- Resend stub
const logs = [];
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://api.resend.com/emails') throw new Error(`unexpected fetch ${url}`);
  if (resendFails) return new Response('provider down', { status: 503 });
  const body = JSON.parse(init.body);
  mail.push({ to: body.to[0], subject: body.subject, html: body.html, text: body.text });
  return new Response('{"id":"em_1"}', { status: 200 });
};
for (const level of ['log', 'warn', 'error']) console[level] = (...a) => logs.push(a.map(String).join(' '));
const print = (s) => process.stdout.write(s + '\n');

for (const name of ['send-approval-email', 'send-notification-emails']) { loading = name; await import(`../supabase/functions/${name}/index.ts`); loading = null; }
const call = async (name, body, headers = {}) => {
  const res = await handlers[name](new Request(`https://fn.example/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://tangy.example', ...headers }, body: JSON.stringify(body),
  }));
  return { status: res.status, json: await res.json().catch(() => null) };
};
const send = (body, user = 'u-admin') => call('send-approval-email', body, { Authorization: `Bearer tok-${user}` });
const drain = () => call('send-notification-emails', {}, { 'x-cron-secret': CRON });
const note = (id) => db.application_notifications.find((n) => n.id === id);
const outbox = (id) => db.email_outbox.find((o) => o.id === `o-${id}`);

let failed = 0;
const check = (cond, label) => { print(`${cond ? 'PASS' : 'FAIL'}  ${label}`); if (!cond) failed++; };

print('--- 1. The queue sends both kinds of email (no admin browser involved)');
reset(); queue();
let r = await drain();
check(r.status === 200 && r.json?.sent === 2 && mail.length === 2, 'one drain run sends the approval and the rejection');
const approval = mail.find((m) => m.to === 'vendor@account.test');
const rejection = mail.find((m) => m.to === 'crew@account.test');
check(!!approval && /Vendor Application Approved/.test(approval.subject) && approval.html.includes('https://tangy.example/join/login'), 'approval: account email, portal link');
check(!!rejection && /Update on your Tangy Crew application/.test(rejection.subject) && rejection.html.includes('No sound roles open this season'), 'rejection: account email, includes the reason');
check(!mail.some((m) => /elsewhere\.test|ignored@outbox/.test(m.to)), 'never the address typed into the form (or the outbox copy)');
check(approval.html.includes('Vik &lt;b&gt;Chai&lt;/b&gt;') && !approval.html.includes('<b>Chai</b>'), 'the name is HTML-escaped (L-02)');
check(rejection.html.includes('&lt;img src=x') && !rejection.html.includes('<img src=x'), 'the reason is HTML-escaped');
check(rejection.text.includes('No sound roles open this season') && approval.text.includes('/join/login'), 'plain-text versions are included');
check(note('n-ap').status === 'sent' && note('n-rj').status === 'sent' && outbox('n-ap').status === 'sent' && outbox('n-rj').status === 'sent', 'both records and both queue rows end as sent');
r = await drain();
check(mail.length === 2, 'a second run sends nothing');

print('--- 2. Console and queue never both send');
reset(); queue();
r = await send({ source_table: 'collaborations', source_id: 'co-1' });
check(r.status === 200 && r.json?.success === true && mail.length === 1 && note('n-ap').status === 'sent', "the admin's immediate send delivers the approval");
r = await drain();
check(mail.length === 2 && mail.filter((m) => m.to === 'vendor@account.test').length === 1, 'the queue then sends only the rejection, not the approval again');
check(outbox('n-ap').status === 'skipped' && /Already sent/.test(outbox('n-ap').last_error), 'the approval queue row is skipped with a reason');
reset(); queue(); note('n-ap').status = 'sending';
r = await drain();
check(!mail.some((m) => m.to === 'vendor@account.test') && outbox('n-ap').status === 'queued', 'while the console holds it, the queue leaves it for the next run');
r = await send({ source_table: 'collaborations', source_id: 'co-1' });
check(r.json?.in_progress === true && !mail.some((m) => m.to === 'vendor@account.test'), 'and the console is told it is in progress, nothing sent twice');

print('--- 3. Failures are retried');
reset(); queue(); resendFails = true;
r = await drain();
check(mail.length === 0 && note('n-ap').status === 'failed' && /provider|503|down|failed/i.test(note('n-ap').error || '') && outbox('n-ap').status === 'queued', 'provider down: recorded as failed, queue row goes back for a retry');
resendFails = false;
r = await drain();
check(mail.length === 2 && note('n-ap').status === 'sent' && note('n-rj').status === 'sent', 'the next run delivers both');

print('--- 4. Rejection from the console, Resend, and checks');
reset();
r = await send({ source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection' });
check(r.json?.success === true && mail.length === 1 && mail[0].to === 'crew@account.test', 'an admin can send the rejection email right away');
r = await send({ source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection' });
check(r.json?.already_sent === true && mail.length === 1, 'sending again without Resend does nothing');
r = await send({ source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection', force: true });
check(r.json?.success === true && mail.length === 2, 'Resend (force) sends it again');
r = await send({ source_table: 'collaborations', source_id: 'co-1', notification_type: 'rejection' });
check(r.status === 404 && mail.length === 2, 'no rejection recorded for an approved application → 404, nothing sent');
r = await send({ source_table: 'collaborations', source_id: 'co-1', notification_type: 'welcome' });
check(r.status === 400, 'unknown email kind → 400');
r = await send({ source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection', force: true }, 'u-vendor');
check(r.status === 403 && mail.length === 2, 'a non-admin cannot trigger it');
reset(); db.profiles.find((p) => p.id === 'u-crew').email = null;
r = await send({ source_table: 'crew_applications', source_id: 'cr-1', notification_type: 'rejection' });
check(r.json?.success === false && note('n-rj').status === 'failed' && note('n-rj').error === 'No linked account email on file.', 'no account email: recorded as failed, nothing sent');

print('--- 5. Logs');
check(!logs.some((l) => /account\.test|elsewhere\.test|re_test|service-role-test|cron_secret/.test(l)), 'no email address or secret in any log line');

print(failed ? `${failed} FAILED` : 'ALL APPLICATION EMAIL CHECKS PASSED');
process.exit(failed ? 1 : 0);
