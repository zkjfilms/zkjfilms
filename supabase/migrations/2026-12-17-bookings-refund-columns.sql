-- Refund details on bookings. The 2026-12-15 migration assumed these already
-- existed, but they were only ever added to the old booking_slots table.
alter table bookings
  add column if not exists refund_status text
    check (refund_status in ('refunded', 'partial_refund', 'no_refund', 'failed')),
  add column if not exists refund_amount_cents integer;

notify pgrst, 'reload schema';
