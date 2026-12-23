-- Couples sessions (2026-12-23). Re-runnable.
-- A couples appointment type collects the partner at booking; each person
-- signs their own copy of the booking document, and the release only counts
-- once every copy is signed.
alter table appointment_types add column if not exists couples boolean not null default false;

alter table bookings add column if not exists partner_name text;
alter table bookings add column if not exists partner_email text;
-- Owner alert: a session within 24 hours whose releases aren't all signed.
alter table bookings add column if not exists release_alert_sent_at timestamptz;

-- Per-document signing reminder (partner copies get their own).
alter table contracts add column if not exists reminder_sent_at timestamptz;

-- A client reschedule makes a new booking row: carry the partner over (their
-- documents already follow via contracts.booking_id).
create or replace function reschedule_booking(
  p_booking_token uuid,
  p_new_start timestamptz,
  p_new_end timestamptz
) returns bookings
language plpgsql
as $$
declare
  v_old bookings;
  v_new bookings;
begin
  select * into v_old from bookings
    where booking_token = p_booking_token and status = 'confirmed'
    for update;

  if not found then
    raise exception 'booking_not_found_or_not_confirmed';
  end if;

  update bookings set status = 'canceled', canceled_at = now(), invoice_id = null
    where id = v_old.id;

  insert into bookings (
    appointment_type_id, client_name, client_email, client_phone,
    start_time, end_time, status, notes, booking_token,
    payment_intent_id, amount_paid_cents, discount_code, discount_cents,
    source, payment_method, internal_notes, series_id, invoice_id,
    partner_name, partner_email
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents, v_old.discount_code, v_old.discount_cents,
    v_old.source, v_old.payment_method, v_old.internal_notes, v_old.series_id, v_old.invoice_id,
    v_old.partner_name, v_old.partner_email
  ) returning * into v_new;

  update invoices set booking_id = v_new.id where booking_id = v_old.id;
  update contracts set booking_id = v_new.id, reminder_sent_at = null where booking_id = v_old.id;

  return v_new;
end;
$$;

revoke execute on function reschedule_booking(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

notify pgrst, 'reload schema';
