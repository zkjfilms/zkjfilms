# Admin booking ("Book Client") — design

**Date:** 2026-12-06 · **Branch:** `admin-booking` · **Status:** owner approved ("yes", 2026-12-06)

## Context

Today every booking comes through the public form (`app/api/bookings/route.ts`): Turnstile, rate limit, open-slot validation, then either an instant confirmation (free type / 100% discount) or a Stripe checkout hold. The owner wants to book clients themselves from the admin area, for free, at any time.

Owner decisions:
- **Times:** any date and time. Normal hours, notice period, advance limit, daily cap and buffers do not apply. Soft clashes produce a warning with "Book anyway"; overlapping another booking is a hard stop.
- **Client email:** the normal free-booking confirmation is sent, behind a "Send confirmation email" checkbox that defaults to on.

## Design

### 1. Schema

Append to `supabase/schema.sql` (re-runnable, same style as the existing `add column if not exists` lines):

```sql
alter table bookings add column if not exists source text not null default 'client'
  check (source in ('client', 'admin'));
```

Existing rows become `client`. The owner runs this in the Supabase SQL editor before deploy.

### 2. Clash rules: `lib/adminBookingClashes.ts` (pure)

`findAdminBookingClashes({ date, startTime, endTime, hours, blockedTimes, busyBlocks, bookings })` returns:

- `conflicts`: overlapping `pending` (unexpired) or `confirmed` bookings — hard stop. Each carries the client name and local time range.
- `warnings`: each one a `{ kind, message }`:
  - `outside_hours` — the day is closed, or the range is not inside the resolved hours (`resolveHoursForDate`).
  - `blocked_time` — overlaps a `blocked_times` row (message includes its reason when set).
  - `google_busy` — overlaps a `google_busy_blocks_cache` block.

Overlap is half-open (`a.start < b.end && b.start < a.end`), matching the `[)` range in the exclusion constraint. Buffers are ignored for admin bookings. Times are minutes since business-local midnight, the same representation `computeOpenSlots` uses.

### 3. API: `app/api/admin/bookings/route.ts`

- `POST`, guarded by `requireAdmin()` (401 otherwise). No Turnstile, no rate limit.
- **Payload:** `appointmentTypeId`, `date` (`YYYY-MM-DD`), `startTime` and `endTime` (`HH:MM`, end after start, same day), `clientName` (required), `clientEmail` (required, `EMAIL_REGEX`), `clientPhone` (optional), `notes` (optional), `sendEmail` (boolean), `force` (boolean). Parsing lives in a pure `parseAdminBookingPayload` in `lib/adminBooking.ts` so it can be tested.
- The appointment type may be active or inactive; it must exist.
- Loads that day's rules/override, blocked times, busy blocks and bookings (business-day UTC bounds, as `fetchOpenSlotsForDate` does) and runs `findAdminBookingClashes`.
  - Any `conflicts` → 409 `{ error: "That time overlaps <name>'s booking (<time range>)." }`.
  - Any `warnings` and `force !== true` → 409 `{ needsConfirmation: true, warnings }`. The form shows them with a "Book anyway" button that resubmits with `force: true`.
- Clears expired pending holds over the range (same update the public route does), then inserts `status: 'confirmed'`, `source: 'admin'`, `amount_paid_cents: null`, `pending_expires_at: null`. A `23P01` exclusion error → the same 409 conflict message (race with a public booking).
- After insert, each failure logged and non-fatal, as in the public route:
  - if `sendEmail`, `sendFreeBookingConfirmedEmail`;
  - `pushBookingToGoogleCalendar`, saving `google_event_id`;
  - `broadcastBookingChange({ date })`, so the public booking page drops the slot live.
- Returns `{ ok: true, bookingId, emailSent }`.

### 4. Admin page: `/admin/bookings/new`

- New nav link **Book Client** in `app/admin/layout.tsx`.
- Server page loads all appointment types (active and inactive, inactive labelled) and the client directory (`getConfirmedBookingClients`).
- Client form (`AdminBookingForm.tsx`):
  - Client name with suggestions from the directory; choosing one fills the email. A new client is typed in by hand.
  - Email, phone (optional).
  - Appointment type; choosing it (or changing the start time) sets the end time to start + duration. The end time stays editable.
  - Date, start time, end time inputs.
  - Notes.
  - "Send confirmation email" checkbox, checked by default.
  - On `needsConfirmation`, the warnings are listed with **Book anyway** and **Change time** buttons.
  - On success: "Booked <name> for <date, time>. Confirmation email sent / not sent." and the form resets.

### 5. Clients list

`source` is stored but the Clients list is not changed in this pass.

## Testing

Vitest (`tests/`):
- `adminBookingClashes.test.ts`: conflict vs. no conflict (including touching edges, which are not overlaps), expired pending ignored, canceled ignored, closed day, partially outside hours, blocked time with reason, Google busy block, multiple warnings at once.
- `adminBooking.test.ts`: payload parsing — missing name/email, bad email, bad date/time format, end not after start, optional phone/notes trimmed to null, booleans default false.

Before commit: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`. Manual check on a preview deploy: book a test client with the email box unchecked, confirm it appears in the day view and Google Calendar, then cancel it.

## Risks

- **SMS reminder worktree:** the paused `worktree-sms-session-reminder` branch also touches bookings (`reminder_sent_at`). Admin bookings are confirmed rows, so they will get reminders once that ships; a small merge conflict in `schema.sql` is possible.
- **Schema first:** deploying before the `source` column exists makes the insert fail. The plan's deploy step runs the SQL first.

## Out of scope

- Editing or cancelling bookings from admin (clients use the manage link; Google Calendar delete exists already).
- Charging or invoicing from this form (the existing Invoices tab covers that).
- Showing `source` in the Clients list.
