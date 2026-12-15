-- REVERSE of 0050_no_double_charge_on_superseded_checkout.sql — run by hand
-- only. Restores settle_payment exactly as 0027 defined it (re-opens H-01:
-- a paid superseded checkout is confirmed again whenever seats are free).
-- No data is changed.

begin;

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
    select coalesce(sum(quantity), 0) into v_taken from bookings
     where event_id = v_booking.event_id and status in ('pending', 'confirmed') and id <> v_booking.id;
    v_taken := v_taken + waitlist_held_seats(v_booking.event_id);
    if v_taken + v_booking.quantity > v_event.capacity then
      v_reason := format('Paid after the checkout hold expired and the seats are gone (%s/%s taken or held).', v_taken, v_event.capacity);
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
            jsonb_build_object('registration_code', v_booking.registration_code, 'previous_status', v_booking.status, 'source', p_source));
  end if;
  return jsonb_build_object('result', 'confirmed', 'booking_id', v_booking.id, 'late', v_late);
end;
$$;
revoke execute on function settle_payment(text, text, bigint, text) from public, anon, authenticated;
grant execute on function settle_payment(text, text, bigint, text) to service_role;

commit;
