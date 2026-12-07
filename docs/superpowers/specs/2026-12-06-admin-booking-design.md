# Admin bookings — design

**Date:** 2026-12-06 · **Branch:** `admin-booking` · **Status:** owner approved core design ("yes", 2026-12-06); scope expanded at owner's request ("add full functionality")

## Context

Today every booking comes through the public form (`app/api/bookings/route.ts`): Turnstile, rate limit, open-slot validation, then either instant confirmation (free type / 100% discount) or a Stripe checkout hold. The admin can see bookings only inside the Availability day view and the Clients rollup, and cannot create, change or cancel one.

The owner wants to book clients themselves, for free, from the admin area — and, per their follow-up, the complete set of controls that goes with that: see every booking, change it, cancel it, record payment, and book quickly from the places they already work.

Owner decisions:
- **Times:** any date and time. Normal hours, notice period, advance limit, daily cap and buffers do not apply to admin actions. Soft clashes give a warning with "Book anyway"; overlapping another booking is a hard stop.
- **Client email:** sent by default, behind a checkbox, for every admin action that has a client-facing email (book, reschedule, cancel).

## Design

### 1. Schema (`supabase/schema.sql`, appended, re-runnable)

```sql
alter table bookings add column if not exists source text not null default 'client'
  check (source in ('client', 'admin'));
alter table bookings add column if not exists payment_method text
  check (payment_method in ('stripe', 'cash', 'venmo', 'check', 'other'));
alter table bookings add column if not exists internal_notes text;
alter table bookings add column if not exists canceled_at timestamptz;
alter table bookings add column if not exists series_id uuid;
update bookings set payment_method = 'stripe' where payment_intent_id is not null and payment_method is null;
```

- `source`: who created it. Existing rows become `client`.
- `payment_method`: how it was paid. Stripe bookings are backfilled; the Stripe webhook and the public discount path set `'stripe'` going forward when money was taken.
- `internal_notes`: owner-only notes, never shown to or emailed to the client (`notes` stays the client's own notes).
- `canceled_at`: set by every cancel path (admin, client manage page) so the list can show when.
- `series_id`: links bookings created together by "Repeat" (§4).

The owner runs this in the Supabase SQL editor before deploy.

### 2. Pure logic (tested)

- `lib/adminBookingClashes.ts` — `findAdminBookingClashes({ startMinutes, endMinutes, hours, blockedTimes, busyBlocks, bookings, ignoreBookingId? })` returns:
  - `conflicts`: overlapping unexpired `pending` or `confirmed` bookings (hard stop), each with client name and local time range. `ignoreBookingId` excludes the booking being rescheduled.
  - `warnings` `{ kind, message }`: `outside_hours` (closed day, or not inside resolved hours), `blocked_time` (includes its reason), `google_busy`.
  - Overlap is half-open, matching the `[)` exclusion constraint. Buffers ignored.
- `lib/adminBooking.ts`:
  - `parseAdminBookingPayload` / `parseAdminBookingUpdate` — field validation (below).
  - `seriesDates(date, repeat)` — dates for a repeat rule (`weekly`, `every_2_weeks`, `monthly` on the same day-of-month, skipping months without it), count 2–12.
  - `paymentStatus(booking)` → `paid` / `free` / `invoiced` / `unpaid` for list badges.
- `lib/adminBookingQuery.ts` — `loadDayContext(date)`: the day's resolved hours, blocked times, busy blocks and bookings (business-day UTC bounds, as `fetchOpenSlotsForDate` does), shared by create and reschedule.

### 3. API (all `requireAdmin()`-guarded, 401 otherwise; no Turnstile, no rate limit)

**`POST /api/admin/bookings`** — create.
- Payload: `appointmentTypeId` (active or inactive, must exist), `date`, `startTime`, `endTime` (`HH:MM`, end after start, same day), `clientName`, `clientEmail` (`EMAIL_REGEX`), `clientPhone?`, `notes?`, `internalNotes?`, `payment` (`{ kind: "free" }` | `{ kind: "paid", amountCents, method }` with method in cash/venmo/check/other | `{ kind: "invoice", amountCents, dueDate? }`), `repeat?` (`{ every, count }`), `sendEmail`, `force`.
- For every date (one, or each `seriesDates`): `loadDayContext` + `findAdminBookingClashes`.
  - Any conflict → 409 listing each conflicting date and booking.
  - Any warnings and `force !== true` → 409 `{ needsConfirmation: true, warnings }` grouped by date.
- Clears expired pending holds over each range (as the public route does), then inserts each as `status 'confirmed'`, `source 'admin'`, shared `series_id` when repeating. Inserts are all-or-nothing: done in one `insert([...])` call so an exclusion race (`23P01`) on any date rejects the whole series with the conflict message.
- Payment: `paid` sets `amount_paid_cents` + `payment_method`. `invoice` calls the existing `createInvoice` (`lib/invoices.ts`) with `bookingId` of the first booking, one line item "<type name> — <date>" per booking at `amountCents` each, and the client's details; the invoice is recorded the same way `/api/admin/invoices` records it and its email is sent with the existing invoice email. An invoice failure does not undo the bookings; the response reports it.
- After insert, per booking (each failure logged, non-fatal): confirmation email if `sendEmail` (one email listing every session for a series), Google Calendar push + save `google_event_id`, `broadcastBookingChange` per date.
- Returns `{ ok: true, bookingIds, emailSent, invoiceUrl? , invoiceError? }`.

**`PATCH /api/admin/bookings/[id]`** — edit. Any subset of:
- Client name/email/phone, `notes`, `internalNotes`, `appointmentTypeId`.
- Time (`date`, `startTime`, `endTime`) with `force`: same clash check with `ignoreBookingId`; a single `update` of start/end (the exclusion constraint makes it atomic — `23P01` → 409).
- Payment: record payment (`amountCents`, `method`) or clear it (non-Stripe only).
- `sendEmail`: when the time changed, sends `sendBookingRescheduledEmail` (existing; its invite keeps the UID so the client's calendar entry moves).
- Google: when time, type or client name changed, delete the old event and push a new one. Broadcast both the old and new dates.

**`POST /api/admin/bookings/[id]/cancel`** — `{ sendEmail, refund }`.
- No notice-window limit. Sets `status 'canceled'`, `canceled_at`.
- `refund` (default on, only offered when `payment_intent_id` exists) creates a full Stripe refund; failure is reported, not fatal.
- Deletes the Google event, broadcasts the date.
- `sendEmail` sends a new `sendBookingCanceledEmail` (branded layout, "Your session on <when> has been canceled", mentions the refund when one was issued, a link to book again).
- `?series=1` cancels every future confirmed booking in the same `series_id`.

**`POST /api/admin/bookings/[id]/resend`** — resends the confirmation email (paid or free variant, matching the booking).

**`GET /api/admin/bookings`** — list (used by the client list page for search/paging): `status` (`upcoming` default, `past`, `canceled`), `q` (name/email contains), `typeId`, `source`; newest-relevant first, 50 per page.

The client manage-page cancel route also sets `canceled_at`; the Stripe webhook and the public discount-covered path set `payment_method 'stripe'` when money was charged.

### 4. Admin pages

**Nav:** a new **Bookings** link (`/admin/bookings`), placed first.

**`/admin/bookings` — list.**
- Tabs: Upcoming / Past / Canceled. Search box (name or email), type filter, source filter (All / Client / Admin).
- Each row: date and time, client name + email, type, payment badge (Paid $X · method / Free / Invoiced / Unpaid), source badge when admin-booked, repeat icon when part of a series. Row links to the detail page.
- **Book client** button top right.

**`/admin/bookings/new` — create** (`AdminBookingForm.tsx`).
- Client name with suggestions from the client directory (`getConfirmedBookingClients`, extended to include phone); picking one fills email and phone.
- Appointment type (inactive ones labelled); picking it, or changing the start time, sets end = start + duration. End stays editable.
- Date, start, end.
- Payment: Free (default) / Already paid (amount defaulting to the type's price, method) / Send invoice (amount defaulting to the type's price, optional due date).
- Repeat: off by default; Weekly / Every 2 weeks / Monthly × 2–12, with the resulting dates previewed under the field.
- Client notes, internal notes, "Send confirmation email" (checked).
- Prefill from query string: `date`, `start`, `type`, `name`, `email`, `phone` — used by the quick links below.
- Warnings → listed (grouped by date for a series) with **Book anyway** / **Change time**. Conflicts → shown inline, no override.
- Success → "Booked <name> for <when>." with email/invoice status, links to **View booking** and **Book another for <name>** (prefilled).

**`/admin/bookings/[id]` — detail.**
- Everything about the booking: client contact (mailto/tel links), type, time, status, source, payment (Stripe payment link when there is one), invoice link if one is attached, client notes, internal notes, created/canceled times, series siblings.
- **Copy client manage link** (the `/manage/<token>` URL).
- Actions: **Edit** (inline form: client details, type, date/time with the same warning flow, notes, internal notes, email-on-reschedule checkbox), **Record payment** / **Clear payment**, **Send invoice** (prefilled to the type price, links the invoice to this booking), **Resend confirmation**, **Cancel** (confirm panel with email and refund checkboxes; for a series, "This booking" / "This and all future in the series").

**Quick links into the create form:**
- Availability day view: each open slot gets a **Book** link (`?date&start&type`), and a **Book a custom time** link on the day; each booking row links to its detail page.
- Clients page: each client gets **Book again** (`?name&email&phone`), and each of their bookings links to its detail page.

### 5. Out of scope

- Charging a card directly from admin (taking card details) — payment collection stays with Stripe-hosted invoices and checkout.
- Partial refunds (full refund only, as the client cancel path does).
- Editing bookings that are already canceled (rebook instead).

## Testing

Vitest (`tests/`):
- `adminBookingClashes.test.ts`: conflict vs. no conflict, touching edges not overlapping, expired pending ignored, canceled ignored, `ignoreBookingId`, closed day, partially outside hours, blocked time with reason, Google busy block, multiple warnings.
- `adminBooking.test.ts`: create/update payload parsing (required fields, bad email, bad date/time, end not after start, payment kinds and amounts, repeat bounds, optional fields → null, booleans default false); `seriesDates` (weekly, every 2 weeks, monthly skipping the 31st in short months, count bounds); `paymentStatus`.

Before commit: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.

Manual check on a preview deploy, using a test client name and the owner's own email: book (email off), see it in the list, day view and Google Calendar; reschedule; record payment; cancel with email on; book a 2-week series and cancel the series.

## Risks

- **Schema first:** deploying before the new columns exist breaks booking inserts. The plan's deploy step runs the SQL first.
- **SMS reminder worktree:** the paused `worktree-sms-session-reminder` branch also edits bookings and `schema.sql`; admin bookings are confirmed rows, so they will get reminders once that ships. Expect a small merge conflict.
- **Google event recreation** on edit changes the event's ID; anything keyed on the old ID (none today) would break.
