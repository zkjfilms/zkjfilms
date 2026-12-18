-- Admin visibility (2026-12-15): booking/gallery history, an email log,
-- refund details on bookings, scheduled-job health and gallery views.
-- Service-role only, like every other table (RLS on, no policies).

-- What happened to a booking / gallery / invoice, and who did it.
create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  booking_id uuid references bookings(id) on delete cascade,
  gallery_id uuid references galleries(id) on delete cascade,
  invoice_id uuid references invoices(id) on delete cascade,
  actor text not null check (actor in ('client', 'admin', 'system')),
  kind text not null,
  summary text not null,
  details jsonb
);
create index if not exists activity_log_booking_idx on activity_log (booking_id, created_at desc);
create index if not exists activity_log_gallery_idx on activity_log (gallery_id, created_at desc);
create index if not exists activity_log_invoice_idx on activity_log (invoice_id, created_at desc);
alter table activity_log enable row level security;

-- Every client email the site sends, sent or failed. No bodies are kept
-- (gallery emails carry passwords).
create table if not exists email_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  booking_id uuid references bookings(id) on delete set null,
  gallery_id uuid references galleries(id) on delete set null,
  invoice_id uuid references invoices(id) on delete set null,
  contract_id uuid references contracts(id) on delete set null,
  kind text not null,
  to_email text,
  subject text not null,
  status text not null check (status in ('sent', 'failed')),
  error text,
  acknowledged_at timestamptz
);
create index if not exists email_log_booking_idx on email_log (booking_id, created_at desc);
create index if not exists email_log_gallery_idx on email_log (gallery_id, created_at desc);
create index if not exists email_log_invoice_idx on email_log (invoice_id, created_at desc);
create index if not exists email_log_failed_idx on email_log (created_at desc) where status = 'failed' and acknowledged_at is null;
alter table email_log enable row level security;

-- Refund details (refund_status / refund_amount_cents: see 2026-12-17-bookings-refund-columns.sql).
alter table bookings add column if not exists refund_fee_cents integer;
alter table bookings add column if not exists canceled_by text check (canceled_by in ('client', 'admin'));

-- Last run of each scheduled job, for the "Needs attention" warning.
create table if not exists job_runs (
  job text primary key,
  last_started_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  last_result jsonb
);
alter table job_runs enable row level security;
alter table google_calendar_sync add column if not exists last_error text;
alter table google_calendar_sync add column if not exists last_error_at timestamptz;

-- When the client opened their gallery.
alter table galleries add column if not exists first_viewed_at timestamptz;
alter table galleries add column if not exists last_viewed_at timestamptz;
alter table galleries add column if not exists view_count integer not null default 0;

notify pgrst, 'reload schema';
