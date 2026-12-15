// razorpay-verify-payment's amount check (audit L-15), through the real
// handler under Node: Deno is shimmed, supabase-js is an in-memory database
// whose settle_payment follows the SQL's rule for the amount (a paid amount
// that differs from the booking total → needs_review; the SQL itself is
// checked in supabase/tests/pricing_settlement.test.sql and
// payment_retry.test.sql), and the Razorpay payments API is a stubbed fetch.
// Run: node scripts/test-verify-payment.mjs
import { register } from 'node:module';
import { createHmac } from 'node:crypto';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('https://esm.sh/@supabase/supabase-js'))
    return { shortCircuit: true, url: 'data:text/javascript,export const createClient = (...a) => globalThis.__createClient(...a);' };
  if (specifier.startsWith('https://esm.sh/qrcode'))
    return { shortCircuit: true, url: 'data:text/javascript,export default { toDataURL: async (t) => "data:image/png;base64," + btoa(t) };' };
  return next(specifier, context);
}`));

const KEY_ID = 'rzp_test_keyid01';
const KEY_SECRET = 'rzp_key_secret_local_0123';
const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon-test', SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
  RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, SITE_URL: 'https://tangy.example' };
let handler;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };

// ---------------------------------------------------------------- database
const db = {};
const settleCalls = [];
const reset = () => {
  settleCalls.length = 0; rzpCalls.length = 0; rzp.mode = 'ok';
  Object.assign(db, {
    profiles: [{ id: 'u-1', email: 'asha@customer.test', full_name: 'Asha', role: 'patron', is_active: true }],
    bookings: [{ id: 'bk-1', user_id: 'u-1', event_id: 'ev-1', status: 'pending', amount: 1180, quantity: 2, razorpay_order_id: 'order_1',
      razorpay_signature_verified: false, registration_code: 'TS-T1', ticket_email_status: 'pending' }],
    tickets: [], events: [{ id: 'ev-1', name: 'Stepwell Night' }], email_outbox: [],
  });
};
const query = (table) => {
  const filters = [];
  const rows = () => db[table].filter((r) => filters.every(([c, v]) => r[c] === v));
  const q = {
    eq: (c, v) => { filters.push([c, v]); return q; },
    order: () => q,
    single: async () => { const r = rows(); return r.length === 1 ? { data: { ...r[0] }, error: null } : { data: null, error: { code: 'PGRST116' } }; },
    maybeSingle: async () => { const r = rows(); return { data: r[0] ? { ...r[0] } : null, error: null }; },
    then: (ok, ko) => Promise.resolve({ data: rows().map((r) => ({ ...r })), error: null }).then(ok, ko),
  };
  return q;
};
const rpc = {
  settle_payment: ({ p_order_id, p_payment_id, p_amount_paise }) => {
    settleCalls.push({ p_order_id, p_payment_id, p_amount_paise });
    const b = db.bookings.find((x) => x.razorpay_order_id === p_order_id);
    if (p_amount_paise !== null && p_amount_paise !== b.amount * 100) {
      b.status = 'needs_review';
      return { result: 'needs_review', booking_id: b.id, reason: `Paid amount ₹${p_amount_paise / 100} does not match the booking total ₹${b.amount}.` };
    }
    Object.assign(b, { status: 'confirmed', razorpay_payment_id: p_payment_id, razorpay_signature_verified: true });
    return { result: 'confirmed', booking_id: b.id };
  },
};
globalThis.__createClient = (_url, _key, opts) => ({
  auth: {
    getUser: async () => {
      const token = (opts?.global?.headers?.Authorization || '').replace('Bearer ', '');
      const p = db.profiles.find((x) => `tok-${x.id}` === token);
      return p ? { data: { user: { id: p.id, email: p.email } }, error: null } : { data: { user: null }, error: { message: 'invalid' } };
    },
  },
  rpc: async (name, args) => ({ data: rpc[name] ? rpc[name](args) : null, error: null }),
  from: (table) => ({
    select: () => query(table),
    insert: (row) => ({ then: (ok, ko) => { db[table].push({ id: `row-${db[table].length + 1}`, ...row }); return Promise.resolve({ error: null }).then(ok, ko); } }),
    update: () => { const chain = { eq: () => chain, then: (ok, ko) => Promise.resolve({ error: null }).then(ok, ko) }; return chain; },
  }),
});

// ---------------------------------------------------------------- Razorpay stub
const rzpCalls = [];
const rzp = { mode: 'ok' };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith('https://api.razorpay.com/v1/payments/')) throw new Error(`unexpected fetch ${u}`);
  rzpCalls.push({ url: u, auth: init?.headers?.Authorization });
  if (rzp.mode === 'down') return new Response('{"error":"upstream"}', { status: 502 });
  if (rzp.mode === 'throw') throw new TypeError('network error');
  const base = { id: 'pay_1', entity: 'payment', order_id: 'order_1', status: 'captured', amount: 118000, currency: 'INR' };
  const body = { ok: base, wrongAmount: { ...base, amount: 100 }, wrongOrder: { ...base, order_id: 'order_other' },
    failed: { ...base, status: 'failed' }, authorized: { ...base, status: 'authorized' } }[rzp.mode];
  return new Response(JSON.stringify(body), { status: 200 });
};
const logs = [];
for (const level of ['log', 'warn', 'error']) console[level] = (...a) => logs.push(a.map(String).join(' '));
const print = (s) => process.stdout.write(s + '\n');

await import('../supabase/functions/razorpay-verify-payment/index.ts');
const verify = async ({ signature } = {}) => {
  const sig = signature ?? createHmac('sha256', KEY_SECRET).update('order_1|pay_1').digest('hex');
  const res = await handler(new Request('https://fn.example/razorpay-verify-payment', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-u-1', Origin: 'https://tangy.example' },
    body: JSON.stringify({ booking_id: 'bk-1', razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sig }),
  }));
  return { status: res.status, json: await res.json().catch(() => null) };
};
const bk = () => db.bookings[0];
let failed = 0;
const check = (cond, label) => { print(`${cond ? 'PASS' : 'FAIL'}  ${label}`); if (!cond) failed++; };

print('--- Razorpay confirms the payment');
reset(); let r = await verify();
check(r.status === 200 && r.json?.success && bk().status === 'confirmed', 'matching captured payment → confirmed');
check(settleCalls[0]?.p_amount_paise === 118000, 'the amount actually paid (paise) is passed to settle_payment for checking');
check(rzpCalls.length === 1 && rzpCalls[0].url.endsWith('/v1/payments/pay_1') && rzpCalls[0].auth === `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`,
  'one lookup of this payment, authenticated with the server-side keys');
reset(); rzp.mode = 'authorized'; r = await verify();
check(r.status === 200 && bk().status === 'confirmed', 'an authorized (auto-capture pending) payment is accepted too');

print('--- Razorpay disagrees');
reset(); rzp.mode = 'wrongAmount'; r = await verify();
check(r.status === 409 && r.json?.review === true && /amount doesn’t match/.test(r.json?.error) && bk().status === 'needs_review', 'paid amount ≠ booking total → held for review, with an accurate message');
reset(); rzp.mode = 'wrongOrder'; r = await verify();
check(r.status === 409 && r.json?.pending === true && settleCalls.length === 0 && bk().status === 'pending', 'payment belongs to another order → nothing settled');
reset(); rzp.mode = 'failed'; r = await verify();
check(r.status === 409 && settleCalls.length === 0 && /please don’t pay again/.test(r.json?.error), 'payment not completed at Razorpay → nothing settled; customer told not to pay again');

print('--- Razorpay unavailable: never blocks a genuine payment');
for (const mode of ['down', 'throw']) {
  reset(); rzp.mode = mode; r = await verify();
  check(r.status === 200 && bk().status === 'confirmed' && settleCalls[0]?.p_amount_paise === null, `lookup ${mode === 'down' ? 'returns 5xx' : 'fails (network)'} → settled on the signature, as before`);
}
reset(); delete env.RAZORPAY_KEY_ID; r = await verify();
check(r.status === 200 && rzpCalls.length === 0 && settleCalls[0]?.p_amount_paise === null, 'no RAZORPAY_KEY_ID → no lookup, settled on the signature');
env.RAZORPAY_KEY_ID = KEY_ID;

print('--- Unchanged');
reset(); r = await verify({ signature: 'deadbeef' });
check(r.status === 400 && rzpCalls.length === 0 && settleCalls.length === 0, 'a bad signature is refused before any lookup');
check(!logs.some((l) => l.includes(KEY_SECRET) || l.includes('asha@customer.test')), 'no secret or customer email in any log line');

print(failed ? `${failed} FAILED` : 'ALL VERIFY-PAYMENT CHECKS PASSED');
process.exit(failed ? 1 : 0);
