-- Tangy Sessions — paying an older, superseded checkout never creates a
-- second booking (0050, audit finding H-01).
-- Test-owned rows only; one transaction, rolled back.
-- Run: scripts/test-db.sh / scripts/test-db-local.sh

\set ON_ERROR_STOP 1
\set QUIET 1
begin;

create schema tt;
create function tt.check(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAIL [%]', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;
-- A hold for user p_user on event p_event; p_name changes the attendee name,
-- which makes it a NEW checkout that supersedes the previous one (0037).
create function tt.hold(p_user uuid, p_event uuid, p_code text, p_qty int, p_name text) returns bookings language sql as $$
  select create_pending_booking(p_user, p_event, p_code, p_name, 'buyer@h01.tangy.test', '9876543210',
         p_qty, null, 'gen', null, (select array_agg('Guest ' || g) from generate_series(1, p_qty) g), '{"answers":{}}'::jsonb);
$$;
create function tt.b(p_code text) returns bookings language sql as $$ select * from bookings where registration_code = p_code; $$;
-- One transaction means now() never moves; real replacing checkouts are
-- always created later, so tests move them 1 minute ahead explicitly.
create function tt.later(p_code text) returns void language sql as $$
  update bookings set created_at = created_at + interval '1 minute' where registration_code = p_code;
$$;
create function tt.tickets_for(p_user uuid, p_event uuid) returns bigint language sql as $$
  select count(*) from tickets t join bookings b on b.id = t.booking_id where b.user_id = p_user and b.event_id = p_event;
$$;
grant usage on schema tt to service_role;
grant execute on all functions in schema tt to service_role;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000f5001', 'a@h01.tangy.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000f5002', 'b@h01.tangy.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000f5003', 'admin@h01.tangy.test', 'authenticated', 'authenticated');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000f5003';
insert into events (id, slug, name, event_date, capacity, price, status, booking_min_quantity, booking_max_quantity) values
  ('00000000-0000-0000-0000-0000000f5e01', 'h01-one', 'H01 Night One', current_date + 20, 10, 500, 'on-sale', 1, 4),
  ('00000000-0000-0000-0000-0000000f5e02', 'h01-two', 'H01 Night Two', current_date + 21, 10, 500, 'on-sale', 1, 4),
  ('00000000-0000-0000-0000-0000000f5e03', 'h01-three', 'H01 Night Three', current_date + 22, 2, 500, 'on-sale', 1, 4),
  ('00000000-0000-0000-0000-0000000f5e04', 'h01-four', 'H01 Night Four', current_date + 23, 10, 500, 'on-sale', 1, 4);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

\echo '--- 1. newer checkout paid first, then the old one: no second booking'
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e01', 'TEST-H1-OLD', 1, 'First Name')).status = 'pending', 'A holds 1 seat');
update bookings set razorpay_order_id = 'order_h1_old' where registration_code = 'TEST-H1-OLD';
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e01', 'TEST-H1-NEW', 2, 'Changed Name')).status = 'pending', 'A starts a new checkout with changed details');
update bookings set razorpay_order_id = 'order_h1_new' where registration_code = 'TEST-H1-NEW';
select tt.later('TEST-H1-NEW');
select tt.check((tt.b('TEST-H1-OLD')).status = 'expired', 'the old hold is superseded (0037, unchanged)');
select tt.check((settle_payment('order_h1_new', 'pay_h1_new', null, 'webhook')) ->> 'result' = 'confirmed', 'the new checkout is paid and confirmed');
select tt.check((settle_payment('order_h1_old', 'pay_h1_old', null, 'webhook')) ->> 'result' = 'needs_review', 'paying the old order afterwards -> needs_review, NOT confirmed');
select tt.check((tt.b('TEST-H1-OLD')).status = 'expired' and (tt.b('TEST-H1-OLD')).payment_status = 'needs_review'
  and (tt.b('TEST-H1-OLD')).razorpay_payment_id = 'pay_h1_old', 'the old booking stays expired, flagged for refund, payment id recorded');
select tt.check(tt.tickets_for('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e01') = 2, 'only the 2 tickets of the paid new checkout exist');
select tt.check((select metadata ->> 'reason' from audit_logs where action = 'payment.needs_review' and resource_id = (tt.b('TEST-H1-OLD')).id::text) like 'Duplicate payment%TEST-H1-NEW%',
  'the review reason names the confirmed booking');
select tt.check(exists (select 1 from notifications where user_id = '00000000-0000-0000-0000-0000000f5003' and title like 'Payment needs review: TEST-H1-OLD%'),
  'admins with payments.view are notified to refund it');
select tt.check((settle_payment('order_h1_old', 'pay_h1_old', null, 'webhook')) ->> 'result' = 'needs_review', 'webhook redelivery stays needs_review (never confirms)');

\echo '--- 2. old checkout paid while the newer one is unpaid: the paid one stands'
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e02', 'TEST-H2-OLD', 1, 'First Name')).status = 'pending', 'A holds 1 seat');
update bookings set razorpay_order_id = 'order_h2_old' where registration_code = 'TEST-H2-OLD';
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e02', 'TEST-H2-NEW', 2, 'Changed Name')).status = 'pending', 'A starts a new checkout');
update bookings set razorpay_order_id = 'order_h2_new' where registration_code = 'TEST-H2-NEW';
select tt.later('TEST-H2-NEW');
select tt.check((select (r ->> 'result') = 'confirmed' and (r ->> 'late')::boolean and (r ->> 'released_holds')::int = 1
                 from settle_payment('order_h2_old', 'pay_h2_old', null, 'webhook') r),
  'paying the OLD order confirms it (late) and releases the unpaid new hold');
select tt.check((tt.b('TEST-H2-OLD')).status = 'confirmed' and (tt.b('TEST-H2-NEW')).status = 'expired', 'old confirmed, new released');
select tt.check(exists (select 1 from audit_logs where action = 'booking.superseded' and resource_id = (tt.b('TEST-H2-NEW')).id::text
                         and metadata ->> 'reason' like '%TEST-H2-OLD%'), 'the release is audited');
select tt.check((settle_payment('order_h2_new', 'pay_h2_new', null, 'webhook')) ->> 'result' = 'needs_review', 'if the new order is paid after all -> needs_review, not a second booking');
select tt.check(tt.tickets_for('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e02') = 1, 'still only the 1 ticket A paid for first');

\echo '--- 3. seats gone: the customer keeps their newer hold'
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e03', 'TEST-H3-OLD', 2, 'First Name')).status = 'pending', 'A holds both seats');
update bookings set razorpay_order_id = 'order_h3_old' where registration_code = 'TEST-H3-OLD';
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5001', '00000000-0000-0000-0000-0000000f5e03', 'TEST-H3-NEW', 1, 'Changed Name')).status = 'pending', 'A switches to 1 seat');
select tt.later('TEST-H3-NEW');
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5002', '00000000-0000-0000-0000-0000000f5e03', 'TEST-H3-B', 1, 'Buyer B')).status = 'pending', 'B takes the other seat');
select tt.check((settle_payment('order_h3_old', 'pay_h3_old', null, 'webhook')) ->> 'result' = 'needs_review', 'the old 2-seat order is paid but seats are gone -> needs_review');
select tt.check((tt.b('TEST-H3-NEW')).status = 'pending', 'A''s newer 1-seat hold is NOT released (A never loses both)');

\echo '--- 4. guest bookings match by email; other customers never block'
reset role;
insert into bookings (registration_code, user_id, event_id, attendee_name, attendee_email, quantity, amount, status, razorpay_order_id, created_at) values
  ('TEST-H4-PAID', null, '00000000-0000-0000-0000-0000000f5e04', 'Guest', 'Guest@H01.tangy.test', 1, 590, 'confirmed', 'order_h4_paid', now() + interval '1 minute'),
  ('TEST-H4-DUP',  null, '00000000-0000-0000-0000-0000000f5e04', 'Guest', 'guest@h01.tangy.test', 1, 590, 'expired', 'order_h4_dup', now()),
  ('TEST-H4-OTHER', null, '00000000-0000-0000-0000-0000000f5e04', 'Someone', 'other@h01.tangy.test', 1, 590, 'expired', 'order_h4_other', now()),
  ('TEST-H4-B', '00000000-0000-0000-0000-0000000f5002', '00000000-0000-0000-0000-0000000f5e04', 'Buyer B', 'b@h01.tangy.test', 1, 590, 'expired', 'order_h4_b', now());
set local role service_role;
select tt.check((settle_payment('order_h4_dup', 'pay_h4_dup', null, 'webhook')) ->> 'result' = 'needs_review', 'a guest with a confirmed booking (same email, any case) -> needs_review');
select tt.check((settle_payment('order_h4_other', 'pay_h4_other', null, 'webhook')) ->> 'result' = 'confirmed', 'a different guest email -> late-accepted as before');
select tt.check((settle_payment('order_h4_b', 'pay_h4_b', null, 'webhook')) ->> 'result' = 'confirmed', 'another account is not blocked by the guest''s booking');

\echo '--- 5. an EARLIER purchase never blocks a later one (buying more is allowed)'
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5002', '00000000-0000-0000-0000-0000000f5e01', 'TEST-H5-FIRST', 1, 'Buyer B')).status = 'pending', 'B buys 1 ticket...');
update bookings set razorpay_order_id = 'order_h5_first' where registration_code = 'TEST-H5-FIRST';
select tt.check((settle_payment('order_h5_first', 'pay_h5_first', null, 'webhook')) ->> 'result' = 'confirmed', '...and pays');
select tt.check((tt.hold('00000000-0000-0000-0000-0000000f5002', '00000000-0000-0000-0000-0000000f5e01', 'TEST-H5-MORE', 1, 'Buyer B')).status = 'pending', 'B starts buying 1 more');
update bookings set razorpay_order_id = 'order_h5_more', created_at = created_at + interval '1 minute' where registration_code = 'TEST-H5-MORE';
update bookings set status = 'expired' where registration_code = 'TEST-H5-MORE';
select tt.check((settle_payment('order_h5_more', 'pay_h5_more', null, 'webhook')) ->> 'result' = 'confirmed', 'paying the second purchase late is accepted (the earlier booking is a separate purchase)');

\echo '--- 6. unchanged behaviour'
select tt.check((settle_payment('order_h4_paid', 'pay_h4_paid', null, 'webhook')) ->> 'result' = 'already_confirmed', 'a confirmed booking redelivered -> already_confirmed');
select tt.check((select not has_function_privilege('authenticated', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')
                    and not has_function_privilege('anon', 'public.settle_payment(text,text,bigint,text)', 'EXECUTE')), 'settle_payment is still service_role only');
reset role;

\echo ''
\echo 'ALL SUPERSEDED CHECKOUT PAYMENT DATABASE TESTS PASSED'
rollback;
