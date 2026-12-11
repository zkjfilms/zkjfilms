-- Direct invoices (2026-12-10): invoices the client pays outside Stripe
-- (Zelle, Venmo, check, bank transfer). See
-- docs/superpowers/specs/2026-12-10-direct-invoices-design.md.
alter table invoices add column if not exists payment_provider text not null default 'stripe'
  check (payment_provider in ('stripe', 'direct'));
alter table invoices alter column stripe_invoice_id drop not null;
alter table invoices alter column stripe_customer_id drop not null;
alter table invoices drop constraint if exists invoices_stripe_ids_check;
alter table invoices add constraint invoices_stripe_ids_check check (
  payment_provider <> 'stripe' or (stripe_invoice_id is not null and stripe_customer_id is not null)
);
alter table invoices add column if not exists invoice_number text unique;
alter table invoices add column if not exists public_token text unique;
alter table invoices add column if not exists payment_methods text[] not null default '{}';
alter table invoices add column if not exists line_bookings jsonb not null default '[]'::jsonb;
alter table invoices add column if not exists source_lines jsonb not null default '[]'::jsonb;
alter table invoices add column if not exists client_phone text;
alter table invoices add column if not exists booking_notes text;
alter table invoices add column if not exists location text;
alter table invoices add column if not exists deposit_cents integer
  check (deposit_cents is null or deposit_cents > 0);
alter table invoices add column if not exists auto_reminders boolean not null default true;
alter table invoices add column if not exists paid_at timestamptz;
alter table invoices add column if not exists line_bookings_booked_at timestamptz;
alter table invoices drop constraint if exists invoices_direct_fields_check;
alter table invoices add constraint invoices_direct_fields_check check (
  payment_provider <> 'direct' or (
    public_token is not null
    and invoice_number is not null
    and cardinality(payment_methods) > 0
    and payment_methods <@ array['zelle', 'venmo', 'check', 'bank_transfer']::text[]
  )
);
create index if not exists invoices_provider_status_idx on invoices (payment_provider, status);

create sequence if not exists direct_invoice_number_seq;
create or replace function next_direct_invoice_number()
returns text
language sql
as $$
  select 'ZKJ-' || lpad(nextval('direct_invoice_number_seq')::text, 4, '0');
$$;
revoke execute on function next_direct_invoice_number() from public, anon, authenticated;

create table if not exists invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  amount_cents integer not null check (amount_cents > 0),
  method text not null
    check (method in ('zelle', 'venmo', 'check', 'bank_transfer', 'cash', 'other')),
  received_on date not null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists invoice_payments_invoice_id_idx on invoice_payments (invoice_id);
create index if not exists invoice_payments_received_on_idx on invoice_payments (received_on);
alter table invoice_payments enable row level security;

create table if not exists invoice_reminders (
  invoice_id uuid not null references invoices(id) on delete cascade,
  kind text not null check (kind in ('before_due', 'overdue_1', 'overdue_7')),
  sent_at timestamptz not null default now(),
  primary key (invoice_id, kind)
);
alter table invoice_reminders enable row level security;

create table if not exists invoice_payment_reports (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  method text not null check (method in ('zelle', 'venmo', 'check', 'bank_transfer')),
  amount_cents integer check (amount_cents is null or amount_cents > 0),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists invoice_payment_reports_open_idx
  on invoice_payment_reports (invoice_id) where resolved_at is null;
alter table invoice_payment_reports enable row level security;

create table if not exists payment_settings (
  id integer primary key default 1 check (id = 1),
  zelle_contact text,
  venmo_handle text,
  check_payable_to text,
  check_mail_address text,
  bank_name text,
  bank_account_name text,
  routing_number text,
  account_number text,
  account_type text check (account_type in ('checking', 'savings')),
  extra_instructions text,
  default_invoice_provider text check (default_invoice_provider in ('stripe', 'direct')),
  updated_at timestamptz not null default now()
);
alter table payment_settings enable row level security;

alter table bookings drop constraint if exists bookings_payment_method_check;
alter table bookings add constraint bookings_payment_method_check
  check (payment_method in ('stripe', 'cash', 'venmo', 'check', 'other', 'zelle', 'bank_transfer'));

notify pgrst, 'reload schema';
