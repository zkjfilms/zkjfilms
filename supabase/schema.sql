-- Run this in Supabase's SQL editor (Project > SQL Editor > New query).
-- Only the service role key (server-side only, see lib/supabase.ts) can
-- read/write this table — RLS is enabled with no policies, so the anon
-- and authenticated roles get zero access by default.

create table if not exists galleries (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  password_hash text not null,
  client_name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  archived_at timestamptz
);

create index if not exists galleries_slug_idx on galleries (slug);

alter table galleries enable row level security;

-- Leads: one record per inquiry, moving through a single status pipeline
-- (new -> contacted -> booked -> completed, or lost at any point) rather
-- than separate leads/bookings tables. Created automatically from the
-- contact form (see app/api/contact/route.ts) or manually in
-- /admin/leads.
create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  session_type text not null,
  message text not null,
  status text not null default 'new'
    check (status in ('new', 'contacted', 'booked', 'completed', 'lost')),
  source text not null default 'contact_form'
    check (source in ('contact_form', 'manual', 'booking')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists leads_status_idx on leads (status);
create index if not exists leads_created_at_idx on leads (created_at desc);

alter table leads enable row level security;

-- Templates: one row per contract type, edited in /admin/templates.
-- Content uses {{token}} placeholders (client_name, client_email,
-- session_type, session_date, today) filled in at contract creation.
create table if not exists templates (
  id uuid primary key default gen_random_uuid(),
  template_type text not null unique,
  content text not null default '',
  updated_at timestamptz not null default now()
);

alter table templates enable row level security;

-- Contracts: a full snapshot of the filled-in template text at creation
-- time (contract_text), so later edits to the template never change an
-- already-created contract. signer_name is the typed name captured at
-- signing — added beyond the originally listed columns since nothing
-- else in this schema stores it, and item 5 requires capturing it.
-- appointment_id traces a contract back to its Acuity booking (see
-- app/api/webhooks/acuity/route.ts). The partial unique index makes
-- appointment_id -> contract idempotent (one contract per booking) while
-- still allowing unlimited manually-created contracts, which have no
-- appointment_id.
create table if not exists contracts (
  id uuid primary key default gen_random_uuid(),
  template_type text not null,
  client_name text not null,
  client_email text not null,
  contract_text text not null,
  signed boolean not null default false,
  signed_at timestamptz,
  signer_name text,
  signer_ip text,
  appointment_id text,
  appointment_date timestamptz,
  email_sent boolean not null default false,
  email_sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists contracts_created_at_idx on contracts (created_at desc);
create index if not exists contracts_signed_idx on contracts (signed);
create unique index if not exists contracts_appointment_id_idx
  on contracts (appointment_id) where appointment_id is not null;

alter table contracts enable row level security;

-- Seed placeholder content — replace via /admin/templates before real use.
insert into templates (template_type, content)
values
  (
    'model_release',
    'MODEL RELEASE AGREEMENT

This Model Release Agreement ("Agreement") is entered into between {{client_name}} ("Model") and Zach K. Johnson ("Photographer") on {{today}}.

For good and valuable consideration, Model grants Photographer the irrevocable right to use, reproduce, and publish photographs taken during the {{session_type}} session on {{session_date}} for portfolio, marketing, and promotional purposes.

Model releases Photographer from any claims arising from the use of these images, provided such use does not portray Model in a defamatory or unlawful manner.

[PLACEHOLDER TEXT — replace with your actual model release language before use.]

By signing below, Model confirms they are 18 years of age or older (or have parental/guardian consent) and agree to the terms above.'
  ),
  (
    'booking_agreement',
    'PHOTOGRAPHY BOOKING AGREEMENT

This Booking Agreement ("Agreement") is entered into between {{client_name}} ("Client") and Zach K. Johnson ("Photographer") on {{today}}, for a {{session_type}} session scheduled on {{session_date}}.

Client agrees to the session terms, including scheduling, payment, and delivery timelines as discussed. A non-refundable deposit may be required to secure the booking date.

Photographer retains copyright to all images produced during the session. Client is granted a personal-use license unless otherwise agreed in writing.

[PLACEHOLDER TEXT — replace with your actual booking agreement language before use.]

By signing below, Client agrees to the terms outlined above.'
  )
on conflict (template_type) do nothing;

-- Native booking, replacing the Acuity embed on /contact. A slot's whole
-- lifecycle lives in one row: admin opens it (status 'open'), a client
-- claims it via /api/book (status -> 'booked', race-safe via an update
-- guarded by `where status = 'open'`), admin can cancel a booked slot to
-- reopen it (clearing client fields) rather than deleting the row.
-- Deliberately no recurring-availability engine for v1 — the admin opens
-- specific slots by hand, which fits the site's existing "every other
-- week" hours better than a rigid weekly-recurrence model would.
create table if not exists booking_slots (
  id uuid primary key default gen_random_uuid(),
  start_time timestamptz not null,
  end_time timestamptz not null,
  session_type text not null,
  status text not null default 'open' check (status in ('open', 'booked')),
  client_name text,
  client_email text,
  client_notes text,
  booked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists booking_slots_start_time_idx on booking_slots (start_time);
create index if not exists booking_slots_status_idx on booking_slots (status);

alter table booking_slots enable row level security;

-- Deposits, private-link tokens, and refund tracking for the native
-- booking system (deposit collection, self-serve reschedule/cancel —
-- see docs/superpowers/specs/2026-08-02-booking-deposits-reschedule-cancellation-design.md).
--
-- booking_token is deliberately NOT the same as `id`: `id` belongs to
-- whichever row currently represents the appointment, but a reschedule
-- moves the client to a *different* row (a different admin-created open
-- slot). The token travels with the client across that move, generated
-- once when a deposit is confirmed and carried forward on every
-- reschedule, so their private link (/manage/[booking_token]) never
-- breaks. It's cleared (set to null) on cancellation and on release
-- back to 'open' generally — lookups always filter status = 'booked',
-- so a stale token on an 'open' row is inert either way.
alter table booking_slots
  add column if not exists deposit_cents integer not null default 0,
  add column if not exists deposit_payment_intent_id text,
  add column if not exists booking_token uuid,
  add column if not exists pending_expires_at timestamptz,
  add column if not exists refund_status text
    check (refund_status in ('refunded', 'partial_refund', 'no_refund', 'failed')),
  add column if not exists refund_amount_cents integer;

alter table booking_slots drop constraint if exists booking_slots_status_check;
alter table booking_slots add constraint booking_slots_status_check
  check (status in ('open', 'pending', 'booked'));

create index if not exists booking_slots_booking_token_idx
  on booking_slots (booking_token);

-- Self-hosted availability & booking system (replaces booking_slots).
create table appointment_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  duration_minutes integer not null check (duration_minutes > 0),
  buffer_before_minutes integer not null default 0 check (buffer_before_minutes >= 0),
  buffer_after_minutes integer not null default 0 check (buffer_after_minutes >= 0),
  price_cents integer not null default 0 check (price_cents >= 0),
  requires_payment boolean not null default false,
  color text not null default '#6b7280',
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table availability_rules (
  id uuid primary key default gen_random_uuid(),
  day_of_week integer not null check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null check (end_time > start_time)
);

create table availability_overrides (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  start_time time,
  end_time time,
  is_closed boolean not null default false,
  check (is_closed or (start_time is not null and end_time is not null and end_time > start_time))
);

create table blocked_times (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  reason text
);

create table bookings (
  id uuid primary key default gen_random_uuid(),
  appointment_type_id uuid not null references appointment_types(id),
  client_name text not null,
  client_email text not null,
  client_phone text,
  start_time timestamptz not null,
  end_time timestamptz not null check (end_time > start_time),
  time_range tstzrange generated always as
    (tstzrange(start_time, end_time, '[)')) stored,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'canceled')),
  notes text,
  booking_token uuid not null default gen_random_uuid(),
  payment_intent_id text,
  amount_paid_cents integer,
  google_event_id text,
  pending_expires_at timestamptz,
  created_at timestamptz not null default now(),
  exclude using gist (time_range with &&)
    where (status in ('pending', 'confirmed'))
);

create index bookings_booking_token_idx on bookings (booking_token);
create index bookings_start_time_idx on bookings (start_time);

create table google_calendar_sync (
  id boolean primary key default true check (id),
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  last_synced_at timestamptz,
  connected boolean not null default false
);
-- Singleton row (id is a boolean pinned to true), so a re-run of this
-- file must not error on the duplicate key — same `on conflict do nothing`
-- shape the templates seed above uses.
insert into google_calendar_sync (id) values (true) on conflict (id) do nothing;

create table scheduling_limits (
  id boolean primary key default true check (id),
  min_notice_hours integer not null default 24,
  max_advance_days integer not null default 365,
  cancel_reschedule_notice_hours integer not null default 24,
  daily_cap integer,
  start_time_interval_minutes integer not null default 30
);
-- Singleton row, same as google_calendar_sync above — re-runnable.
insert into scheduling_limits (id) values (true) on conflict (id) do nothing;

-- Replaced wholesale on every cron poll, never incrementally updated.
create table google_busy_blocks_cache (
  id uuid primary key default gen_random_uuid(),
  start_time timestamptz not null,
  end_time timestamptz not null check (end_time > start_time),
  synced_at timestamptz not null default now()
);

-- Postgres-backed rate limiting for public API routes (see
-- lib/rateLimit.ts) — a serverless function's in-memory state isn't
-- shared across invocations/regions, so counting hits here is what
-- actually throttles anything in production.
create table rate_limit_hits (
  id uuid primary key default gen_random_uuid(),
  ip text not null,
  endpoint text not null,
  created_at timestamptz not null default now()
);
create index rate_limit_hits_ip_endpoint_idx on rate_limit_hits (ip, endpoint, created_at);

-- Atomic reschedule: cancels the current confirmed booking and inserts a
-- replacement in one transaction. If the new insert violates the
-- exclusion constraint (someone else just took that time), the whole
-- transaction — including the cancellation — rolls back, so the client
-- never ends up with neither booking.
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

  update bookings set status = 'canceled' where id = v_old.id;

  insert into bookings (
    appointment_type_id, client_name, client_email, client_phone,
    start_time, end_time, status, notes, booking_token,
    payment_intent_id, amount_paid_cents
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents
  ) returning * into v_new;

  return v_new;
end;
$$;

-- --------------------------------------------------------------------
-- Row Level Security for the self-hosted booking tables.
--
-- Since NEXT_PUBLIC_SUPABASE_ANON_KEY is inlined into the browser bundle
-- (lib/supabaseBrowser.ts, for Realtime Broadcast), anyone can read it out
-- of the page source. Supabase's default project setup grants `all` on
-- public-schema tables to the `anon` role, so *RLS is the only thing*
-- standing between that key and these tables — including bookings (client
-- name/email/phone/notes) and google_calendar_sync (the owner's Google
-- OAuth access + refresh tokens). The tables above this block have had RLS
-- since they were created; these nine were missed.
--
-- Deliberately zero policies: deny-by-default. Every legitimate access
-- path in this codebase goes through getSupabaseClient() (the service-role
-- key), which bypasses RLS entirely, and Realtime Broadcast subscriptions
-- don't depend on table grants. A permissive policy here would be strictly
-- worse than none.
alter table appointment_types        enable row level security;
alter table availability_rules       enable row level security;
alter table availability_overrides   enable row level security;
alter table blocked_times            enable row level security;
alter table bookings                 enable row level security;
alter table google_calendar_sync     enable row level security;
alter table scheduling_limits        enable row level security;
alter table google_busy_blocks_cache enable row level security;
alter table rate_limit_hits          enable row level security;

-- Postgres grants `execute` on new functions to PUBLIC by default, and
-- Supabase exposes every public-schema function at
-- POST /rest/v1/rpc/<name>. reschedule_booking does zero validation of its
-- own — the notice window, business hours, blocked times and daily cap all
-- live in app/api/manage/[token]/reschedule/route.ts, which calls the RPC
-- only after checking them — so leaving it callable by anon would let
-- anyone holding a booking token bypass all of it. The app's own call path
-- uses the service-role key and is unaffected by this revoke.
revoke execute on function reschedule_booking(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- The old booking_slots system was retired in Task 25; the table was
-- dropped directly in the live database. Dropping it here too keeps a
-- fresh provision from this file consistent with production (nothing in
-- the codebase references it any more).
drop table if exists booking_slots;

-- Known limitation: the `create table` statements for the nine tables
-- above are plain `create table`, not `create table if not exists`, so
-- re-running this whole file against an already-provisioned database
-- errors on the first of them. This file's convention is append-only —
-- historical statements aren't edited — so the fix is left as a
-- documented rough edge rather than a rewrite of those lines. In practice
-- this file is applied statement-block-by-statement via the Supabase SQL
-- Editor, not run end to end.

-- Second factor for client galleries: an optional 4-digit PIN, checked
-- after the password in app/api/gallery-access/route.ts. Nullable with
-- no default — a null pin_hash means the gallery has no PIN and the
-- second step never appears, which is what keeps every gallery created
-- before this column existed working unchanged.
alter table galleries add column if not exists pin_hash text;

-- Public showcase videos for /films — self-hosted via the same public R2
-- bucket used for marketing photos (zkjfilms-public), not the private
-- client-gallery bucket. RLS enabled with no policies, matching every
-- other admin-managed table in this schema — all access goes through the
-- service-role client server-side.
create table videos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text,
  video_key text not null,
  poster_key text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index videos_sort_order_idx on videos (sort_order);

alter table videos enable row level security;

-- Discount codes: admin-managed percentage or fixed-amount codes clients
-- enter on the booking form before checkout (see app/api/bookings/route.ts
-- and app/admin/discount-codes). Applied server-side by lowering the
-- Stripe Checkout line-item amount directly — Stripe itself never sees a
-- "discount," just a smaller total. RLS enabled with no policies,
-- matching every other admin-managed table in this schema.
create table discount_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  type text not null check (type in ('percentage', 'fixed_amount')),
  value integer not null check (value > 0),
  active boolean not null default true,
  expires_at timestamptz,
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  redemption_count integer not null default 0,
  appointment_type_ids uuid[],
  created_at timestamptz not null default now(),
  check (type <> 'percentage' or value <= 100)
);

alter table discount_codes enable row level security;

alter table bookings add column if not exists discount_code text;
alter table bookings add column if not exists discount_cents integer;

-- reschedule_booking (defined when the booking system was first built)
-- must also carry discount_code/discount_cents forward, same as every
-- other payment-related column it already copies (payment_intent_id,
-- amount_paid_cents) — otherwise a reschedule silently drops which code,
-- if any, was applied to the original booking. CREATE OR REPLACE
-- preserves the existing revoke below (Postgres keeps a function's ACL
-- across a replace as long as the owner is unchanged).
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

  update bookings set status = 'canceled' where id = v_old.id;

  insert into bookings (
    appointment_type_id, client_name, client_email, client_phone,
    start_time, end_time, status, notes, booking_token,
    payment_intent_id, amount_paid_cents, discount_code, discount_cents
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents, v_old.discount_code, v_old.discount_cents
  ) returning * into v_new;

  return v_new;
end;
$$;

-- Atomic redemption increment: called from the booking-confirmed webhook
-- (lib/bookingsWebhook.ts) so two nearly-simultaneous checkouts for the
-- same capped code can't both push redemption_count past
-- max_redemptions. Also called directly from app/api/bookings/route.ts
-- for a fully-free booking, where a discount code covers the whole price
-- and there's no checkout to wait on. A plain supabase-js `.update()`
-- can't express `redemption_count = redemption_count + 1` as a relative
-- expression, so this needs to be a function.
create or replace function increment_discount_code_redemption(p_code text)
returns void
language sql
as $$
  update discount_codes
  set redemption_count = redemption_count + 1
  where code = p_code
    and (max_redemptions is null or redemption_count < max_redemptions);
$$;

-- Same reasoning as reschedule_booking's existing revoke: Postgres grants
-- execute on new functions to PUBLIC by default, and Supabase exposes
-- every public-schema function at POST /rest/v1/rpc/<name>. Leaving this
-- callable by anon would let anyone increment a code's redemption count
-- directly, exhausting a limited-use code without ever booking anything.
-- The webhook's own call path uses the service-role key and is
-- unaffected by this revoke.
revoke execute on function increment_discount_code_redemption(text)
  from public, anon, authenticated;

-- Persisted per-gallery favorites (hearted photos). image_key is an R2
-- object key (see lib/r2.ts's GalleryMedia.key) — gallery photos aren't
-- rows in this database, they're listed live from R2, so a favorite is
-- just "this key was hearted in this gallery." on delete cascade means
-- gallery:delete cleans up a gallery's favorites automatically.
create table if not exists gallery_favorites (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references galleries(id) on delete cascade,
  image_key text not null,
  favorited_at timestamptz not null default now(),
  unique (gallery_id, image_key)
);

create index if not exists gallery_favorites_gallery_id_idx
  on gallery_favorites (gallery_id);

alter table gallery_favorites enable row level security;

-- Client-facing "gallery ready" notifications. client_email is set (or
-- updated) whenever an admin sends the notification from
-- /admin/galleries/[slug] — not captured at gallery:create time, since
-- galleries can predate this feature. credentials_sent_at is bookkeeping
-- only (drives the "Not yet sent" / "Last sent <date>" admin UI state);
-- it does not gate anything.
alter table galleries add column if not exists client_email text;
alter table galleries add column if not exists credentials_sent_at timestamptz;

-- Seed placeholder content — replace via /admin/templates before real use.
insert into templates (template_type, content)
values (
  'gallery_ready',
  'Hi {{client_name}},

Your gallery, {{gallery_title}}, is ready to view!

{{gallery_url}}

Password: {{gallery_password}}
PIN: {{gallery_pin}}

Enjoy your photos,
Zach K. Johnson'
)
on conflict (template_type) do nothing;

-- Pre-session reminder emails, sent 2 days before a confirmed booking's
-- start_time by the send-session-reminders cron (see
-- app/api/cron/send-session-reminders/route.ts). reminder_sent_at is the
-- only dedup mechanism — set after a successful send, not before, since
-- unlike gallery credentials this is pure bookkeeping with no
-- functional consequence if the write itself ever failed.
alter table bookings add column if not exists reminder_sent_at timestamptz;

-- Explicit admin-set flag (checkbox in /admin/appointment-types), not a
-- name match on "Boudoir" — so renaming an appointment type later can't
-- silently change which reminder template it gets.
alter table appointment_types add column if not exists uses_boudoir_reminder boolean not null default false;

-- Seed placeholder content — replace via /admin/templates before real use.
insert into templates (template_type, content) values (
  'session_reminder',
  'Hi {{client_name}},

Just a reminder that your {{session_type}} session is coming up on {{session_date}}!

A few things to keep in mind:
- Arrive a few minutes early so we can start on time.
- Wear something you feel comfortable and confident in.
- If anything comes up and you need to reschedule, just reply to this email.

Looking forward to it,
Zach K. Johnson'
) on conflict (template_type) do nothing;

insert into templates (template_type, content) values (
  'session_reminder_boudoir',
  'Hi {{client_name}},

Just a reminder that your {{session_type}} session is coming up on {{session_date}}!

A few things to keep in mind:
- The studio is a private, judgment-free space — it''s just us.
- Bring a couple of outfit options if you''re unsure what you want to shoot in.
- If you''re planning hair, nails, or waxing, most people prefer to have that done a day or two ahead rather than the same day.
- If anything comes up and you need to reschedule, just reply to this email.

Looking forward to it,
Zach K. Johnson'
) on conflict (template_type) do nothing;

-- Invoicing (see docs/superpowers/specs/2026-09-14-invoicing-design.md).
-- Purely additive — never reads or writes bookings.amount_paid_cents /
-- payment_intent_id, which keep meaning exactly what they mean today for
-- the existing pay-at-booking Checkout Session flow. status mirrors
-- Stripe's own invoice status exactly and is only ever written by the
-- stripe-invoices webhook (lib/invoicesWebhook.ts) — never by an admin
-- API route directly.
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  client_email text not null,
  booking_id uuid references bookings(id),
  stripe_invoice_id text not null unique,
  stripe_customer_id text not null,
  status text not null default 'draft'
    check (status in ('draft', 'open', 'paid', 'void', 'uncollectible')),
  due_date date,
  hosted_invoice_url text,
  created_at timestamptz not null default now()
);

create index if not exists invoices_booking_id_idx on invoices (booking_id);
create index if not exists invoices_status_idx on invoices (status);

alter table invoices enable row level security;

create table if not exists invoice_line_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  description text not null,
  amount_cents integer not null check (amount_cents > 0),
  sort_order integer not null default 0
);

create index if not exists invoice_line_items_invoice_id_idx
  on invoice_line_items (invoice_id);

alter table invoice_line_items enable row level security;

alter table invoices add column if not exists session_date_time text;

alter table invoices add column if not exists booking_conflict boolean not null default false;

-- Public types are listed on /book (and feed the homepage's starting
-- prices and the FAQ's pricing answer). Private ones are hidden there but
-- stay fully usable from the admin (invoices, discount codes, admin
-- bookings) and bookable through a private link: /book?id=<type id>.
alter table appointment_types add column if not exists is_public boolean not null default true;

-- Admin bookings (2026-12-06)
alter table bookings add column if not exists source text not null default 'client'
  check (source in ('client', 'admin'));
alter table bookings add column if not exists payment_method text
  check (payment_method in ('stripe', 'cash', 'venmo', 'check', 'other'));
alter table bookings add column if not exists internal_notes text;
alter table bookings add column if not exists canceled_at timestamptz;
alter table bookings add column if not exists series_id uuid;
create index if not exists bookings_series_id_idx on bookings (series_id);
update bookings set payment_method = 'stripe'
  where payment_intent_id is not null and payment_method is null;

-- The invoice that bills exactly this booking. An admin invoice for a
-- repeat series covers several bookings but invoices.booking_id holds only
-- the first, so coverage, payment recording and cancel-voiding key off this
-- column instead of inferring siblings. Backfill: an invoice's linked
-- booking is one it billed. This adds a second FK between bookings and
-- invoices, so PostgREST embeds must name theirs
-- (invoices!bookings_invoice_id_fkey / invoices!invoices_booking_id_fkey).
alter table bookings add column if not exists invoice_id uuid references invoices(id);
create index if not exists bookings_invoice_id_idx on bookings (invoice_id);
update bookings b set invoice_id = i.id
  from invoices i
  where i.booking_id = b.id and b.invoice_id is null;

-- reschedule_booking, third revision (admin bookings): the replacement row
-- must also carry forward the admin-bookings columns (source,
-- payment_method, internal_notes, series_id, invoice_id) — same rule as the
-- discount_code revision above. The old row now gets canceled_at like
-- every other cancellation path, and any invoice linked to the old row is
-- re-pointed at the replacement so the booking's invoice/payment status
-- follows it. invoice_id moves to the replacement (cleared on the old row)
-- so an invoice still bills exactly one row per session. CREATE OR
-- REPLACE keeps the function's ACL (the revoke near
-- the RLS block); the revoke is re-stated below anyway so this block is
-- safe to run on its own.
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
    source, payment_method, internal_notes, series_id, invoice_id
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents, v_old.discount_code, v_old.discount_cents,
    v_old.source, v_old.payment_method, v_old.internal_notes, v_old.series_id, v_old.invoice_id
  ) returning * into v_new;

  update invoices set booking_id = v_new.id where booking_id = v_old.id;

  return v_new;
end;
$$;

revoke execute on function reschedule_booking(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin bookings: client email optional (2026-12-07)
-- The owner can book clients who have no email (they get the manage link
-- another way). The public booking route still requires an email.
-- Re-runnable.
-- ---------------------------------------------------------------------------
alter table bookings alter column client_email drop not null;
alter table bookings drop constraint if exists bookings_client_email_source_check;
alter table bookings add constraint bookings_client_email_source_check
  check (client_email is not null or source = 'admin');
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Model release e-sign / fillable documents (2026-12-07)
-- See docs/superpowers/specs/2026-12-07-model-release-esign-design.md.
-- Re-runnable.
-- ---------------------------------------------------------------------------
alter table appointment_types add column if not exists booking_document text;

alter table contracts alter column client_email drop not null;
alter table contracts add column if not exists booking_id uuid references bookings(id) on delete set null;
alter table contracts add column if not exists series_id uuid;
alter table contracts add column if not exists form_schema jsonb;
alter table contracts add column if not exists form_data jsonb;
alter table contracts add column if not exists signature_png text;
alter table contracts add column if not exists signer_user_agent text;
alter table contracts add column if not exists voided_at timestamptz;
alter table contracts add column if not exists signer_role text not null default 'primary';
alter table contracts drop constraint if exists contracts_signer_role_check;
alter table contracts add constraint contracts_signer_role_check
  check (signer_role in ('primary', 'partner'));
create index if not exists contracts_booking_id_idx on contracts (booking_id);
create unique index if not exists contracts_one_active_per_booking
  on contracts (booking_id, template_type)
  where booking_id is not null and voided_at is null and signer_role = 'primary';

-- reschedule_booking v4: v3 + documents follow the booking to its new row.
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
    source, payment_method, internal_notes, series_id, invoice_id
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents, v_old.discount_code, v_old.discount_cents,
    v_old.source, v_old.payment_method, v_old.internal_notes, v_old.series_id, v_old.invoice_id
  ) returning * into v_new;

  update invoices set booking_id = v_new.id where booking_id = v_old.id;
  update contracts set booking_id = v_new.id where booking_id = v_old.id;

  return v_new;
end;
$$;

revoke execute on function reschedule_booking(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- Keep whatever model_release text existed, then install the rewritten,
-- fillable release (owner-approved copy, 2026-12-07). Only replaces text
-- that can't drive the form (no field markers).
insert into templates (template_type, content)
  select 'model_release_previous', content from templates
  where template_type = 'model_release' and content not like '%{{field:medium}}%'
on conflict (template_type) do update set content = excluded.content, updated_at = now();

update templates set updated_at = now(), content = $release$MODEL RELEASE & STUDIO CONDUCT AGREEMENT
Last updated: December 2026

This agreement is between {{client_name}} ("Model") and Zach K. Johnson ("Photographer") of ZK Imagery, LLC, 2101 W Broadway, Columbia, MO 65203 ("the Business").

1. MEDIA PERMISSIONS
Subject to the Model's choices in Section 3, which control over anything else in this agreement, the Model grants Photographer and the Business the perpetual right to take, use, publish and republish photographs, video and other visual media of the Model from this session — in whole or in part, edited or composited, under the Model's own name or a fictitious name (unless Anonymous or Private is chosen) — in any medium now known or later developed, including print and online, for art, editorial, portfolio, promotion, advertising or trade.

No image or video will be published or shared until the Model has reviewed and approved it.

The Model consents to editing, retouching and compositing, including changes to color, size, shape, perspective, context and background. The Model releases Photographer, the Business and anyone acting with their permission from any claim arising from such changes, or from use consistent with this agreement, including claims of libel or violation of the right of publicity or privacy.

The Model may receive and keep all completed photographs and use them for any purpose consistent with the visibility chosen in Section 3.

2. STUDIO CONDUCT
Before the session, the Model will tell Photographer about any needs, accommodations, medical issues (such as allergies to materials, fabrics or food) or limits that could affect the shoot.

Photographer will never approach or touch the Model without asking first and receiving explicit consent. Any touch is limited to directing a pose, adjusting hair or hand placement, placing a costume or lingerie piece, or helping when the Model asks.

Both parties will act professionally during the session and in any later communication about it. Crude comments, suggestions, or physical or sexual contact not agreed to before the shoot will not be tolerated from either party. If the Model behaves this way, the session ends and the Model will be asked to leave the studio. If Photographer does, the Model may end the session immediately.

The Model may pause or end the session, or withdraw consent to any content, at any time and for any reason.

Photographer may stop a session at any time if this agreement is violated, or at his discretion. Photographer will not shoot anything racist, sexist, violent, degrading, overtly political or non-consensual (including consensual non-consensual), or otherwise in poor taste. If the Model asks for such content, or keeps asking after being told no, the session ends and the Model will be asked to leave.

3. CONSENT TO CONTENT
This session has been advertised, discussed and understood to be erotic, sensual and/or sexually explicit. Check each option you consent to and leave unchecked anything you don't. Nothing will be asked for or shot that isn't checked here.

{{field:medium}}

{{field:visibility}}

{{field:style}}

Depending on the content chosen, Photographer may give explicit direction, limited to what is being shot. Photographer will have no sexual contact with the Model. Any partner who appears must be a consenting adult, must sign their own copy of this agreement and must show valid photo ID before shooting begins. If consent is withdrawn at any point, or anything not agreed to is suggested, the shoot stops immediately.

4. AGE AND IDENTIFICATION
The Model confirms they are at least 18 years old and able to sign contracts in their own name. The Model must show a valid government-issued photo ID (driver's license, state ID or passport) on the day of the shoot. Photographer will check it visually and will not keep a copy. Without valid ID, the shoot will not happen.

5. RELEASE OF LIABILITY
To the fullest extent permitted by law, the Model releases and holds harmless Photographer, the Business and their employees, contractors, agents, representatives, heirs and assigns from any claim, demand or cause of action arising from the Model's participation in the session, including injury, loss or damage. The Model understands the risks involved and accepts responsibility for them. This release does not cover gross negligence or intentional misconduct.

6. GENERAL
This agreement is governed by the laws of Missouri. If any part is found unenforceable, the rest remains in effect. It binds the Model and the Model's heirs, legal representatives and assigns. The Model has read this agreement in full before signing and understands it.$release$
where template_type = 'model_release' and content not like '%{{field:medium}}%';

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Inquiry releases (2026-12-07): a release sent from Admin → Leads before the
-- client books. Only these can attach to a later booking from the same
-- person; releases made by hand in New contract never do. Re-runnable.
-- ---------------------------------------------------------------------------
alter table contracts add column if not exists inquiry boolean not null default false;
create index if not exists contracts_inquiry_unlinked_idx
  on contracts (template_type, lower(client_email))
  where inquiry and booking_id is null and voided_at is null;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Availability schedules (2026-12-07): recurring open hours (e.g. every
-- other Fri–Sun) plus saved hours to pick from. Replaces the fixed weekly
-- hours in availability_rules, which nothing reads any more (kept for now,
-- drop later). Day changes (availability_overrides) still win over these.
-- Re-runnable.
-- ---------------------------------------------------------------------------
create table if not exists hours_presets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table hours_presets enable row level security;

create table if not exists availability_schedules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  days_of_week smallint[] not null
    check (cardinality(days_of_week) > 0 and days_of_week <@ array[0,1,2,3,4,5,6]::smallint[]),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  every_n_weeks smallint not null default 1 check (every_n_weeks between 1 and 8),
  anchor_date date not null,
  starts_on date not null,
  ends_on date check (ends_on is null or ends_on >= starts_on),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table availability_schedules enable row level security;

-- Optional wording for the footer's "Studio Hours" line; blank = generated.
alter table scheduling_limits add column if not exists hours_display_text text;

-- Starting point: open every other Fri–Sun, 9 AM–5 PM, first weekend Dec 11–13.
insert into hours_presets (name, start_time, end_time, sort_order)
select 'Studio day', '09:00', '17:00', 0
where not exists (select 1 from hours_presets);

insert into availability_schedules
  (name, days_of_week, start_time, end_time, every_n_weeks, anchor_date, starts_on)
select 'Studio weekends', array[0,5,6]::smallint[], '09:00', '17:00', 2, '2026-12-11', '2026-12-11'
where not exists (select 1 from availability_schedules);

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Gallery admin (2026-12-07): galleries can be created and managed from
-- Admin → Galleries and linked to the booking they came from. Re-runnable.
-- ---------------------------------------------------------------------------
alter table galleries add column if not exists booking_id uuid references bookings(id) on delete set null;
create index if not exists galleries_booking_id_idx on galleries (booking_id);

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Session descriptions (2026-12-07): optional "what's included" line per
-- appointment type, shown on /book. Re-runnable.
-- ---------------------------------------------------------------------------
alter table appointment_types add column if not exists description text;

notify pgrst, 'reload schema';

-- Media library + site photos (spec: docs/superpowers/specs/2026-12-09-media-library-design.md).
-- Safe to re-run: if-not-exists / create-or-replace throughout, nothing dropped.

create table if not exists media_assets (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  width int not null,
  height int not null,
  alt text not null default '',
  category text not null
    check (category in ('headshots', 'creative_portraits', 'boudoir', 'music', 'general')),
  tags text[] not null default '{}',
  source_gallery_id uuid references galleries(id) on delete set null,
  source_booking_id uuid references bookings(id) on delete set null,
  source_filename text,
  source_client_name text,
  release_override_at timestamptz,
  release_override_name text,
  created_at timestamptz not null default now()
);

create unique index if not exists media_assets_source_unique_idx
  on media_assets (source_gallery_id, source_filename)
  where source_gallery_id is not null;
create index if not exists media_assets_category_idx on media_assets (category);

alter table media_assets enable row level security;

create table if not exists media_placements (
  id uuid primary key default gen_random_uuid(),
  slot text not null,
  asset_id uuid not null references media_assets(id) on delete restrict,
  position int not null default 0,
  focal_x smallint not null default 50 check (focal_x between 0 and 100),
  focal_y smallint not null default 50 check (focal_y between 0 and 100),
  mobile_asset_id uuid references media_assets(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create unique index if not exists media_placements_slot_asset_idx
  on media_placements (slot, asset_id);
create index if not exists media_placements_slot_position_idx
  on media_placements (slot, position);
create index if not exists media_placements_asset_idx on media_placements (asset_id);
create index if not exists media_placements_mobile_asset_idx
  on media_placements (mobile_asset_id) where mobile_asset_id is not null;

alter table media_placements enable row level security;

-- Replaces a grid slot's whole order in one transaction (last save wins,
-- never an interleaved mix). Position = index in p_asset_ids.
create or replace function set_grid_order(p_slot text, p_asset_ids uuid[])
returns void
language plpgsql
as $$
begin
  delete from media_placements where slot = p_slot;
  insert into media_placements (slot, asset_id, position)
  select p_slot, a.id, a.ord - 1
  from unnest(p_asset_ids) with ordinality as a(id, ord);
end;
$$;

-- Same reasoning as reschedule_booking's revoke: Postgres grants EXECUTE to
-- PUBLIC by default; only the service role (server-side) should call this.
revoke execute on function set_grid_order(text, uuid[]) from public, anon, authenticated;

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

-- Gallery expiry reminder (2026-12-11): one email to the client about a
-- week before their gallery expires. Cleared when the expiry date changes.
alter table galleries add column if not exists expiry_reminder_sent_at timestamptz;

notify pgrst, 'reload schema';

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

-- Refund details (refund_status / refund_amount_cents added 2026-12-17;
-- the older ones above are on booking_slots, not bookings).
alter table bookings
  add column if not exists refund_status text
    check (refund_status in ('refunded', 'partial_refund', 'no_refund', 'failed')),
  add column if not exists refund_amount_cents integer;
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

-- ---------------------------------------------------------------------------
-- Couples sessions (2026-12-23). Re-runnable.
-- ---------------------------------------------------------------------------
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
