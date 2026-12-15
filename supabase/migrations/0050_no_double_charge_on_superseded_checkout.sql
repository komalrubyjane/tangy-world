-- 0050 — No double booking when an older, superseded checkout is paid (H-01).
--
-- Problem: starting a new checkout for the same session only marks the
-- earlier unpaid hold 'expired' (0037); its Razorpay order can still be paid.
-- settle_payment (0027) then treated that payment as an ordinary late payment
-- and confirmed it whenever seats were free — a second booking, second set of
-- tickets and a double charge, if the newer checkout was paid too.
--
-- Fix (settle_payment only; same signature, SECURITY DEFINER, search_path and
-- grants — service_role only): when a payment arrives for an expired/failed
-- booking, look for the same purchaser's LATER bookings for that session
-- (same account; same email when the booking has no account) — the checkout
-- that replaced this one. Earlier purchases are never affected:
--   * a CONFIRMED one exists  -> needs_review ("duplicate payment"), nothing is
--     confirmed, admins with payments.view are notified to refund it;
--   * only PENDING ones exist -> they are released ('expired', audited as
--     booking.superseded) and the paid booking is confirmed as before, so the
--     booking the customer actually paid for is the one that stands. If the
--     newer order is paid afterwards it meets the first rule.
-- Everything else in settle_payment is unchanged. No data is changed.

begin;

do $$
begin
  if to_regprocedure('public.settle_payment(text,text,bigint,text)') is null
     or to_regprocedure('public.confirm_booking_and_issue_tickets(uuid)') is null
     or to_regprocedure('public.waitlist_held_seats(uuid,uuid)') is null then
    raise exception 'STOP: 0050 expects settle_payment (0027), confirm_booking_and_issue_tickets and waitlist_held_seats.';
  end if;
end $$;

create or replace function settle_payment(p_order_id text, p_payment_id text, p_amount_paise bigint default null, p_source text default 'webhook')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_event_id uuid;
  v_event events%rowtype;
  v_booking bookings%rowtype;
  v_taken int;
  v_reason text;
  v_late boolean := false;
  v_other bookings%rowtype;
  v_released int := 0;
begin
  if p_source not in ('webhook', 'verify') or coalesce(p_order_id, '') = '' or coalesce(p_payment_id, '') = '' then
    raise exception 'Invalid settlement request.';
  end if;
  select event_id into v_event_id from bookings where razorpay_order_id = p_order_id;
  if v_event_id is null then
    return jsonb_build_object('result', 'not_found');
  end if;
  select * into v_event from events where id = v_event_id for update;
  select * into v_booking from bookings where razorpay_order_id = p_order_id for update;

  if v_booking.status = 'confirmed' then
    return jsonb_build_object('result', 'already_confirmed', 'booking_id', v_booking.id);
  end if;

  if p_amount_paise is not null and p_amount_paise <> v_booking.amount::bigint * 100 then
    v_reason := format('Paid amount ₹%s does not match the booking total ₹%s.', p_amount_paise / 100.0, v_booking.amount);
  elsif v_booking.status in ('cancelled', 'refunded') then
    v_reason := 'Payment arrived for a booking that was already cancelled.';
  elsif v_booking.status in ('expired', 'failed') then
    v_late := true;
    -- 0050: a LATER booking by the same purchaser (account, or email when
    -- there is no account) for this session is the checkout that replaced
    -- this one (0037 supersedes on changed details; a timed-out hold is
    -- replaced the same way). If it is confirmed, this payment is a duplicate:
    -- never confirm it, send it to review for a refund. If it is only an
    -- unpaid hold, release it, so the booking the customer actually paid for
    -- is the one that stands. EARLIER confirmed bookings are separate
    -- purchases and never block (buying more tickets later is allowed).
    select * into v_other from bookings
     where event_id = v_booking.event_id and id <> v_booking.id and status = 'confirmed'
       and (case when v_booking.user_id is not null then user_id = v_booking.user_id
                 else user_id is null and lower(attendee_email) = lower(v_booking.attendee_email) end)
       and created_at > v_booking.created_at
     order by created_at desc limit 1;
    -- ...or this hold was itself released (below) because the customer paid an
    -- earlier checkout: that paid booking stands and this payment is the duplicate.
    if v_other.id is null then
      select b.* into v_other from audit_logs l join bookings b on b.id = (l.metadata ->> 'paid_booking_id')::uuid
       where l.action = 'booking.superseded' and l.resource_type = 'booking' and l.resource_id = v_booking.id::text
         and l.metadata ? 'paid_booking_id' and b.status = 'confirmed'
       order by l.created_at desc limit 1;
    end if;
    if v_other.id is not null then
      v_reason := format('Duplicate payment: this checkout was paid, but the same customer already has confirmed booking %s for this session. Refund this payment in Razorpay.',
                         v_other.registration_code);
    else
      -- Capacity first. The purchaser's own unpaid holds don't count: they
      -- are released only if this payment is going to be confirmed, so a
      -- customer never loses both bookings.
      select coalesce(sum(quantity), 0) into v_taken from bookings
       where event_id = v_booking.event_id and status in ('pending', 'confirmed') and id <> v_booking.id
         and not (status = 'pending' and created_at > v_booking.created_at
                  and (case when v_booking.user_id is not null then user_id = v_booking.user_id
                            else user_id is null and lower(attendee_email) = lower(v_booking.attendee_email) end));
      v_taken := v_taken + waitlist_held_seats(v_booking.event_id);
      if v_taken + v_booking.quantity > v_event.capacity then
        v_reason := format('Paid after the checkout hold expired and the seats are gone (%s/%s taken or held).', v_taken, v_event.capacity);
      else
        with released as (
          update bookings set status = 'expired', expired_at = now()
           where event_id = v_booking.event_id and id <> v_booking.id and status = 'pending' and created_at > v_booking.created_at
             and (case when v_booking.user_id is not null then user_id = v_booking.user_id
                       else user_id is null and lower(attendee_email) = lower(v_booking.attendee_email) end)
          returning id, registration_code
        ), logged as (
          insert into audit_logs (actor_id, actor_email, actor_role, action, resource_type, resource_id, event_id, metadata)
          select null, null, 'system', 'booking.superseded', 'booking', r.id::text, v_booking.event_id,
                 jsonb_build_object('registration_code', r.registration_code,
                                    'reason', 'released: the customer paid their earlier checkout ' || v_booking.registration_code,
                                    'paid_booking_id', v_booking.id, 'paid_registration_code', v_booking.registration_code)
            from released r
          returning 1
        )
        select count(*) into v_released from logged;
      end if;
    end if;
  elsif v_booking.status <> 'pending' then
    v_reason := format('Unexpected booking state %s.', v_booking.status);
  end if;

  if v_reason is not null then
    update bookings set razorpay_payment_id = p_payment_id, razorpay_signature_verified = true,
                        payment_status = 'needs_review', payment_updated_at = now()
     where id = v_booking.id;
    insert into audit_logs (actor_id, actor_email, actor_role, action, resource_type, resource_id, event_id, metadata)
    values (null, null, 'system', 'payment.needs_review', 'booking', v_booking.id::text, v_booking.event_id,
            jsonb_build_object('registration_code', v_booking.registration_code, 'status', v_booking.status, 'reason', v_reason,
                               'payment_id', p_payment_id, 'source', p_source));
    perform notify_permission_holders('payments.view', 'payment.review',
      'Payment needs review: ' || v_booking.registration_code, v_reason || ' Refund it in Razorpay or reseat the guest.',
      '/admin-portal/bookings?q=' || v_booking.registration_code, v_booking.event_id);
    return jsonb_build_object('result', 'needs_review', 'booking_id', v_booking.id, 'reason', v_reason);
  end if;

  update bookings set status = 'confirmed', razorpay_payment_id = p_payment_id, razorpay_signature_verified = true,
                      payment_status = 'captured', payment_updated_at = now()
   where id = v_booking.id;
  perform confirm_booking_and_issue_tickets(v_booking.id);
  if v_late then
    insert into audit_logs (actor_id, actor_email, actor_role, action, resource_type, resource_id, event_id, metadata)
    values (null, null, 'system', 'payment.late_accepted', 'booking', v_booking.id::text, v_booking.event_id,
            jsonb_build_object('registration_code', v_booking.registration_code, 'previous_status', v_booking.status, 'source', p_source,
                               'released_holds', v_released));
  end if;
  return jsonb_build_object('result', 'confirmed', 'booking_id', v_booking.id, 'late', v_late, 'released_holds', v_released);
end;
$$;
revoke execute on function settle_payment(text, text, bigint, text) from public, anon, authenticated;
grant execute on function settle_payment(text, text, bigint, text) to service_role;

commit;
