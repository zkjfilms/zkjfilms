# Direct invoices (no Stripe) — design

Date: 2026-12-10
Status: approved in brainstorming, pending spec review

## Problem

Every invoice today is a Stripe invoice (lib/invoices.ts): Stripe hosts the pay
page, and the stripe-invoices webhook marks it paid and books any dated line
items. On a large invoice, Stripe's card fee (2.9% + 30¢) costs $35–40. The
owner wants to invoice clients and be paid directly (Zelle, Venmo, check, bank
transfer) with zero processing fees.

## Decisions

- Direct invoices are a second **payment provider** on the existing invoices
  feature, not a separate system. One list, one form, one client history.
- Payment methods offered: **Zelle, Venmo, Check, Bank transfer (ACH/wire)**.
  Chosen **per invoice** (all on by default).
- Bank routing/account numbers appear **only on the private invoice page**,
  never in emails. Zelle/Venmo/check details may appear in emails.
- Payments are **recorded individually** (partial payments supported). Dated
  line items are booked once payments reach the deposit (or on the first
  payment when there's no deposit) — see Additions #4.
- **Automatic reminder emails** for unpaid direct invoices.
- Out of scope: converting an invoice between providers; online "pay by card"
  fallback on direct invoices; reminders for Stripe invoices (Stripe handles those).

## Data model (one SQL migration, appended to supabase/schema.sql)

### `invoices` (altered)
- `payment_provider text not null default 'stripe' check (in ('stripe','direct'))`
- `stripe_invoice_id`, `stripe_customer_id` become nullable; check constraint:
  both non-null when provider = 'stripe'.
- `invoice_number text unique` — direct invoices get `ZKJ-0001`, `ZKJ-0002`, …
  from a Postgres sequence `direct_invoice_number_seq` (assigned on insert via
  a `next_direct_invoice_number()` function). Null for Stripe invoices, whose
  number stays in Stripe (unchanged).
- `public_token text unique` — 32-byte random, url-safe; required for direct.
- `payment_methods text[]` — subset of `{zelle, venmo, check, bank_transfer}`;
  non-empty when direct.
- `line_bookings jsonb` — `[{appointmentTypeId, date, startTime}]` plus
  `booking_client_phone`, `booking_notes`, `location` columns (what Stripe
  metadata holds for Stripe invoices).
- `memo text` — the description shown at the top of the invoice.
- `total_cents integer` — stored at creation for direct (Stripe reads from Stripe).
- `auto_reminders boolean not null default true`
- `paid_at timestamptz`
- `deposit_cents integer` (nullable, ≤ total) and `line_bookings_booked_at
  timestamptz` (see Additions #4)
- `status` gains no new value: `open` covers partial; partial/overdue are
  derived (see Status).

### `invoice_payments` (new)
`id, invoice_id (fk, cascade), amount_cents (>0), method
('zelle','venmo','check','bank_transfer','cash','other'), received_on date,
note text, created_at`. RLS on, service role only.

### `invoice_reminders` (new)
`invoice_id, kind ('before_due','overdue_1','overdue_7'), sent_at`, unique
`(invoice_id, kind)` — makes the reminder job idempotent.

### `payment_settings` (new, single row, `id = 1` check)
`zelle_contact, venmo_handle, check_payable_to, check_mail_address, bank_name,
bank_account_name, routing_number, account_number, account_type
('checking','savings'), extra_instructions, updated_at`. RLS on, no public
policies; read only via the service-role client on the server.

### `bookings.payment_method`
Check constraint widened to add `'zelle'` and `'bank_transfer'`.

## Status (pure functions in `lib/directInvoices.ts`, unit-tested)
- `paidCents = sum(invoice_payments.amount_cents)`, `balance = total - paid`.
- Display status: `void` | `paid` (balance ≤ 0) | `partial` (0 < paid < total)
  | `overdue` (balance > 0 and due_date < today in business timezone) | `open`.
- Overpayment is rejected at record time (amount ≤ balance).

## Admin

### Paperwork → Payment details (`/admin/payment-details`)
Form editing `payment_settings`. Account number shown masked (`••••1234`)
with a "Reveal" toggle. Page starts with `requireAdmin()` (enforced by
tests/adminPageAuth.test.ts).

### Invoice form
- New **Payment** choice: `Stripe (card)` | `Direct (no fees)`.
- Direct shows four method checkboxes, all checked by default; a method whose
  settings are blank is disabled with "Set up in Payment details".
- Direct adds an **Automatic reminders** checkbox (on by default).
- Billing-address fields hidden for direct (only Stripe customers use them).
- Line items, linked booking, book-on-payment lines, location, due date work
  exactly as today. Due date defaults to 30 days out, as Stripe's does.

### Invoice list
- Provider badge (`Stripe` / `Direct`), status shows `Partial · $X due`,
  `Overdue`.
- Direct invoice actions: **Record payment**, **Resend**, **Copy link**,
  **Void** (only when no payments recorded), and an expandable payment history
  with **Undo** per payment (deletes the row; if the invoice drops back below
  paid, status returns to `open` — bookings already created stay).
- Record payment form: amount (default = balance), method, received date
  (default today), note, "Email receipt to client" (checked).

### Today dashboard
Overdue direct invoices listed with balance and days overdue.

## Client-facing

### Invoice page `/invoice/[token]`
- Server component; looks up by `public_token` with provider = 'direct'.
  Unknown token → 404. Void → "This invoice has been canceled" (no payment info).
- `robots: noindex, nofollow`; `Cache-Control: private, no-store`;
  `Referrer-Policy: no-referrer`.
- Shows branding, invoice number, issue/due dates, location (if sessions),
  line items, total, paid so far, balance, status banner (Paid in full /
  Partially paid / Overdue).
- One card per allowed method with copy buttons:
  - Zelle: contact + "Memo: ZKJ-0001"
  - Venmo: handle + link `https://venmo.com/<handle>` (no amount prefill
    beyond what Venmo's URL supports; memo text shown)
  - Check: payable to, mail-to address, "Write ZKJ-0001 on the memo line"
  - Bank transfer: bank, account name, routing, account number, type
- Fraud notice: "We will never email you new bank details. If you get a
  message saying our account changed, call us before sending money."
- Print stylesheet so "Save as PDF" produces a clean invoice. Payment cards
  hidden once paid in full.

### Emails (lib/email.ts)
- `sendInvoiceEmail` reused with a provider-aware variant: button "View invoice
  & payment options" → invoice page; body lists Zelle/Venmo/check details
  when allowed, and "Bank transfer details are on your invoice page" — never
  routing/account numbers. Owner copy email unchanged.
- `sendInvoicePaymentReceiptEmail` (new): "Payment received — $600 via Zelle.
  Remaining balance $600" or "Paid in full — thank you".
- `sendInvoiceReminderEmail` (new), three kinds:
  - `before_due` — 3 days before due date: friendly heads-up.
  - `overdue_1` — 1 day after due: "This invoice is now past due."
  - `overdue_7` — 7 days after due: final reminder.
  Each shows balance and links to the invoice page. Owner receives a short
  copy ("Reminder sent to X for ZKJ-0001, $Y outstanding").

## Recording a payment — `POST /api/admin/invoices/[id]/payments`
1. Validate: invoice is direct, not void, amount ≤ balance.
2. Insert payment row; recompute; if balance hits 0 set `status='paid'`,
   `paid_at=now()`.
3. If this payment makes total paid cross the booking threshold (deposit, or
   first payment when no deposit) — tracked by a `line_bookings_booked_at`
   column so it happens exactly once:
   - Book `line_bookings` using the same logic the Stripe webhook uses.
     **Refactor:** extract `bookInvoiceLineBookings(invoiceRow, pending[],
     invoiceNumber, totalCents)` from lib/invoicesWebhook.ts into
     `lib/invoiceBookings.ts`; both the webhook and this route call it
     (Google Calendar push, client confirmation email, owner conflict email,
     `booking_conflict` flag — unchanged behavior).
   - For a linked booking (`booking_id` / `bookings.invoice_id`), record
     payment via `allocateInvoicePayment` with the payment's method.
4. Send receipt email if requested. Email failures don't fail the request;
   the response reports them so the UI can say "Recorded, but the receipt
   email failed".
- `DELETE /api/admin/invoices/[id]/payments/[paymentId]` undoes a payment.
- Void route branches on provider: direct = set `status='void'` (rejected if
  payments exist); stripe = unchanged.
- Resend route branches on provider.
- Stripe webhook is unaffected: it looks rows up by `stripe_invoice_id`
  (lib/invoicesWebhook.ts), which is null on direct rows, so they never match.

## Automatic reminders
- `lib/invoiceReminders.ts` → `sendDueInvoiceReminders(now)`: finds direct
  invoices with status `open`, `auto_reminders = true`, a client email, and a
  due date; for each kind whose trigger date (business timezone) is today or
  earlier and has no `invoice_reminders` row, inserts the row first (unique
  constraint = idempotent), then sends. Only the latest applicable kind is
  sent if several are pending (e.g. invoice created already overdue → send
  `overdue_1` only, mark `before_due` skipped). `before_due` is skipped for
  invoices created less than 3 days before due.
- Route `GET /api/cron/send-invoice-reminders`, `CRON_SECRET` bearer auth,
  same shape as send-session-reminders.
- Triggered by a new daily GitHub Actions workflow,
  `.github/workflows/send-invoice-reminders.yml`, modeled on
  send-session-reminders.yml, scheduled for ~9:00 AM business time (UTC cron
  that doesn't shift for DST; a one-hour drift is acceptable).
- Admin: per-invoice "Automatic reminders" toggle editable from the list;
  payment history panel shows reminders sent.

## Additions (folded in after design approval)

1. **Booking page "Send invoice" supports Direct.** lib/adminBookingInvoice.ts
   (`invoiceAdminBookings`) and the booking detail / new-booking payment
   fields gain the same Stripe | Direct choice. A direct invoice made here is
   linked via `bookings.invoice_id` exactly like a Stripe one, so payment
   recording and cancel-voiding keep working (cancel voids a direct invoice
   only if it has no payments; otherwise it stays open and the admin is told).
2. **Client history shows direct invoices.** app/admin/clients/[bookingId]
   lists each invoice with provider, number, total, paid, balance, status, and
   links to the client page (direct) or Stripe page (stripe). Totals use
   `total_cents` for direct rows.
3. **Default provider.** `payment_settings.default_invoice_provider`
   ('stripe' | 'direct', default 'direct' once any method is configured;
   'stripe' otherwise). Pre-selects the Payment choice everywhere.
4. **Deposit to reserve.** Optional `deposit_cents` on direct invoices
   (≤ total). Invoice page and email show "Deposit due to reserve your date:
   $X" alongside the full balance and due date. Book-on-payment lines are
   booked when **paid ≥ deposit** (or on first payment when no deposit),
   instead of strictly on the first payment. Reminders still key on the full
   balance and due date.
5. **"I've sent payment" on the invoice page.** The client picks the method,
   optional amount and note, and submits. Stores a row in
   `invoice_payment_reports (id, invoice_id, method, amount_cents null, note,
   created_at, resolved_at)`, emails the owner ("Jane says she sent $600 via
   Zelle for ZKJ-0001 — check your account"), and the page shows "Payment
   reported — we'll confirm once it arrives." It does **not** change paid
   status. Admin list shows a "Payment reported" badge; recording a payment
   (or dismissing) resolves open reports. Limited to 3 open reports per
   invoice; honeypot field for bots. Reminders are paused while a report is
   open (no nagging someone who says they paid).
6. **Edit before payment.** A direct invoice with no payments can be edited
   (client, line items, methods, due date, deposit, reminders) — Stripe
   invoices can't be, direct ones can. Optional "Email the updated invoice"
   on save. Once any payment exists, only due date, methods and reminders are
   editable.
7. **Duplicate.** "Duplicate" on any invoice opens the form pre-filled (client
   + line items, no dates/bookings), as a new direct or Stripe invoice.
8. **Payments export for taxes.** Admin → Invoices → "Export payments (CSV)"
   with a date range (default: this calendar year): date received, invoice
   number, client, method, amount, note. Covers direct payments; Stripe
   payments stay in Stripe's own reports (noted on the page). Stripe no longer
   being the record keeper is the main thing lost by going direct, so this
   replaces it.
9. **Venmo guidance.** Payment details page notes that receiving business
   payments on a personal Venmo profile violates Venmo's terms, and that
   business profiles charge a fee to receive — so Zelle or bank transfer are
   the fee-free choices for large invoices. The invoice form warns when Venmo
   is checked on an invoice over $500.

## Security
- `payment_settings` never sent to the client bundle except on the invoice
  page (server-rendered) and the admin page.
- `POST /invoice/[token]/report` (Additions #5) is the only public write: token
  lookup, open-report cap, honeypot, length limits on note.
- Public token is 256-bit random; invoice IDs are never accepted on the
  public page.
- All new admin pages/routes use `requireAdmin()`.

## Testing
- Unit: status/balance/overdue derivation; reminder selection (which kind,
  idempotency, skip rules); payment validation (overpay, void, provider).
- Route tests: record/undo payment, void with/without payments, first-payment
  booking path calls the shared booker once, receipt email failure path.
- Public page: unknown token 404; void shows no payment details; bank numbers
  absent from email HTML.
- Additions: booking threshold with/without deposit (exactly once, also
  after undo + re-record); report cap and reminder pause; edit allowed only
  without payments; CSV export rows and date range; booking-page Direct
  invoice links `bookings.invoice_id`; cancel with payments keeps invoice open.
- tests/adminPageAuth.test.ts covers `/admin/payment-details`.
- Existing Stripe invoice tests still pass after the webhook refactor.
- Live check: owner sends a $1 direct invoice to their own email, opens the
  page, records a partial and final payment, confirms receipts and a booked
  line item.

## Rollout
Owner runs the migration SQL in Supabase, fills in Payment details, then main
is pushed (Vercel auto-deploys). The reminder workflow needs no new secret
(reuses `CRON_SECRET`).

## Implementation notes (2026-12-10)

Built from `docs/superpowers/plans/2026-12-10-direct-invoices.md`. Differences from this design:
- No `total_cents` or `memo` columns: totals are summed from `invoice_line_items`; copy is fixed.
- Added `source_lines`, `client_phone`, `booking_notes`, `location` so edit and duplicate can re-fill the form.
- Tests are pure-function unit tests (this repo has no mocked route tests); route decisions live in tested helpers in `lib/directInvoices.ts` and `lib/paymentSettings.ts`.
- Linked bookings are marked paid only when the invoice is paid in full; undoing below full clears them.
- Duplicate drops the deposit along with dates and bookings.
