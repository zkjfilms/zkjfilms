# Admin Bookings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A full Bookings section in `/admin`: list, create (free / already paid / invoiced, any time, repeat), detail, edit/reschedule, record payment, invoice, resend, cancel (with refund + client email), and quick-book links from the day view and Clients page.

**Architecture:** Pure, Vitest-tested logic in `lib/adminBooking.ts` and `lib/adminBookingClashes.ts`; one server-only loader `lib/adminBookingQuery.ts`; admin-only route handlers under `app/api/admin/bookings/`; server pages + client components under `app/admin/bookings/`. Reuses existing email, Google Calendar, realtime broadcast, Stripe refund and `createInvoice` helpers.

**Tech Stack:** Next.js 16 App Router (route `params` are a `Promise`), Supabase JS (service client via `getSupabaseClient()`), Tailwind v4, Vitest (`tests/**/*.test.ts`, `@/` alias), Stripe, Resend.

**Spec:** `docs/superpowers/specs/2026-12-06-admin-booking-design.md`

## Global Constraints

- **Read the Next docs first.** Before writing route handlers or pages, read the relevant guide under `node_modules/next/dist/docs/` (route handlers, dynamic route params, `useSearchParams`/`searchParams` page prop). Do not add `middleware.ts`.
- **Branch:** `admin-booking` in `~/Projects/portfolio-site`. Do not push. Do not merge.
- **Commit trailer:** every commit message ends with exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` — never any other model name.
- **Admin auth:** every `/api/admin/bookings*` handler starts with `if (!(await requireAdmin())) return Response.json({ error: "Unauthorized." }, { status: 401 });`. Admin pages are already gated by `app/admin/layout.tsx`.
- **Time zone:** all date/time math uses `BUSINESS_TIME_ZONE` helpers in `lib/scheduling.ts` (`businessLocalToUtcIso`, `businessDayUtcBounds`, `utcIsoToBusinessDate`, `addMinutesToTime`, `formatClockTime`). Never build `T00:00:00Z` literals.
- **Side effects are non-fatal:** email, Google Calendar, broadcast, refund and invoice failures after a committed DB write are logged with `console.error` and reported in the response; they never roll back the booking. Same pattern as `app/api/bookings/route.ts`.
- **Styling:** match existing admin components (`app/admin/leads/AddLeadForm.tsx`, `app/admin/invoices/InvoiceForm.tsx`): `border-border`, `text-muted`, `text-foreground`, `text-accent`, uppercase tracking labels. No new UI libraries.
- **Do not edit or print `.env.local`.** Do not run the schema SQL against any database; the owner does that.
- **Verification before each commit:** `npm test`, `npx tsc --noEmit`, `npm run lint`. Task 7 also runs `npm run build`.

---

### Task 1: Schema + pure logic (clash rules, payload parsing, series dates, payment status)

**Files:**
- Modify: `supabase/schema.sql` (append)
- Create: `lib/adminBookingClashes.ts`, `lib/adminBooking.ts`, `tests/adminBookingClashes.test.ts`, `tests/adminBooking.test.ts`

**Interfaces — Produces:**
```ts
// lib/adminBookingClashes.ts
export type ClashBooking = { id: string; clientName: string; startMinutes: number; endMinutes: number; status: "pending" | "confirmed" | "canceled"; pendingExpiresAt: string | null };
export type ClashWarning = { kind: "outside_hours" | "blocked_time" | "google_busy"; message: string };
export type ClashConflict = { bookingId: string; clientName: string; timeRange: string };
export function findAdminBookingClashes(p: {
  startMinutes: number; endMinutes: number;
  hours: { startTime: string; endTime: string } | null; // resolveHoursForDate result
  blockedTimes: { startTime: string; endTime: string; reason: string | null }[];
  busyBlocks: { startMinutes: number; endMinutes: number }[];
  bookings: ClashBooking[];
  ignoreBookingId?: string;
  now: Date;
}): { conflicts: ClashConflict[]; warnings: ClashWarning[] };
export function minutesToTime(m: number): string; // 570 -> "09:30"

// lib/adminBooking.ts
export type PaymentInput = { kind: "free" } | { kind: "paid"; amountCents: number; method: "cash" | "venmo" | "check" | "other" } | { kind: "invoice"; amountCents: number; dueDate: string | null };
export type RepeatInput = { every: "weekly" | "every_2_weeks" | "monthly"; count: number };
export type AdminBookingPayload = { appointmentTypeId: string; date: string; startTime: string; endTime: string; clientName: string; clientEmail: string; clientPhone: string | null; notes: string | null; internalNotes: string | null; payment: PaymentInput; repeat: RepeatInput | null; sendEmail: boolean; force: boolean };
export function parseAdminBookingPayload(body: unknown): AdminBookingPayload | { error: string };
export type AdminBookingUpdate = { clientName?: string; clientEmail?: string; clientPhone?: string | null; notes?: string | null; internalNotes?: string | null; appointmentTypeId?: string; time?: { date: string; startTime: string; endTime: string }; payment?: { amountCents: number; method: "cash" | "venmo" | "check" | "other" } | null; sendEmail: boolean; force: boolean };
export function parseAdminBookingUpdate(body: unknown): AdminBookingUpdate | { error: string };
export function seriesDates(date: string, repeat: RepeatInput | null): string[];
export type PaymentStatus = { kind: "paid"; amountCents: number | null; method: string | null } | { kind: "invoiced"; url: string | null } | { kind: "free" };
export function paymentStatus(b: { amount_paid_cents: number | null; payment_method: string | null }, invoices: { status: string; hosted_invoice_url: string | null }[]): PaymentStatus;
```

- [ ] **Step 1: Append schema** to the end of `supabase/schema.sql`, with a comment header `-- Admin bookings (2026-12-06)`:

```sql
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
```

- [ ] **Step 2: Write failing tests.**

`tests/adminBookingClashes.test.ts` — use a helper `b(id, start, end, status = "confirmed", pendingExpiresAt = null)` building `ClashBooking` with `clientName: "Client " + id`. `now = new Date("2026-12-06T12:00:00Z")`. Base call: `startMinutes: 600, endMinutes: 660, hours: { startTime: "09:00:00", endTime: "17:00:00" }`, empty arrays. Cases:
1. Overlapping confirmed booking (630–690) → one conflict with `clientName "Client 1"`, `timeRange "10:30 AM–11:30 AM"` (use `formatClockTime(minutesToTime(...))`, joined by `–`).
2. Touching edges (540–600 and 660–720) → no conflicts.
3. Canceled overlapping → none. Pending with `pendingExpiresAt` before `now` → none. Pending unexpired (or null expiry) → conflict.
4. `ignoreBookingId` equal to the overlapping booking's id → none.
5. `hours: null` → warning `outside_hours` with message `"This day is closed in your normal hours."`.
6. Range 1020–1080 with hours 09–17 → `outside_hours` message `"Outside your normal hours (9:00 AM–5:00 PM)."`. Range fully inside → no warning.
7. Blocked time `10:30:00–11:00:00` reason `"Dentist"` → `blocked_time` message `"Overlaps blocked time 10:30 AM–11:00 AM (Dentist)."`; reason null → no parenthetical.
8. Busy block 630–640 → `google_busy` message `"Overlaps a busy event on your Google Calendar (10:30 AM–10:40 AM)."`.
9. All three warnings at once → `warnings.length === 3`, order: outside_hours, blocked_time, google_busy.

`tests/adminBooking.test.ts`:
- `parseAdminBookingPayload` valid minimal body → `payment {kind:"free"}`, `repeat null`, `sendEmail false`, `force false`, empty phone/notes/internalNotes → `null`, strings trimmed.
- Errors (assert `"error" in result`): missing name, bad email, date `"2026-1-5"`, time `"9:00"`, end ≤ start, `payment.kind "paid"` with `amountCents` 0 or non-integer, `method "bitcoin"`, `kind "invoice"` with amount ≤ 0, invoice `dueDate` malformed, repeat count 1 or 13, unknown `every`.
- `parseAdminBookingUpdate`: `{ sendEmail: true }` alone → valid with no other keys; `time` validated like create; `payment: null` allowed (clear); `clientEmail` bad → error; empty `clientName` → error; `clientPhone ""` → `null`.
- `seriesDates("2026-12-06", null)` → `["2026-12-06"]`; weekly ×3 → `["2026-12-06","2026-12-13","2026-12-20"]`; every_2_weeks ×2 → `["2026-12-06","2026-12-20"]`; monthly from `"2027-01-31"` ×4 → `["2027-01-31","2027-03-31","2027-05-31","2027-07-31"]` (months without day 31 skipped, still 4 dates); weekly across DST (`"2027-03-07"` ×2) → `["2027-03-07","2027-03-14"]`.
- `paymentStatus`: amount 15000 cash → `{kind:"paid", amountCents:15000, method:"cash"}`; no amount but an invoice with status `paid` → `{kind:"paid", amountCents:null, method:"stripe"}`; open invoice → `{kind:"invoiced", url}`; void invoice only → `{kind:"free"}`; nothing → `{kind:"free"}`.

- [ ] **Step 3: Run `npm test`** — new files fail (modules missing).

- [ ] **Step 4: Implement `lib/adminBookingClashes.ts`.** Pure; imports only `formatClockTime` from `./scheduling`. `timeToMinutes("HH:MM[:SS]")`. Overlap `a.start < b.end && b.start < a.end`. A booking blocks when `status === "confirmed"`, or `status === "pending"` and (`pendingExpiresAt === null` or `new Date(pendingExpiresAt) > now`). Outside-hours check: `hours === null` → closed message; else warn when `startMinutes < hoursStart || endMinutes > hoursEnd`, message uses `formatClockTime(hours.startTime)` etc.

- [ ] **Step 5: Implement `lib/adminBooking.ts`.** Pure; imports `EMAIL_REGEX` from `./scheduling`. Regexes: date `/^\d{4}-\d{2}-\d{2}$/`, time `/^\d{2}:\d{2}$/` (compare times as strings — zero-padded so lexical works; end must be `>` start). Amounts: `Number.isInteger(x) && x > 0`. `seriesDates` uses UTC date arithmetic on `YYYY-MM-DD` (`new Date(Date.UTC(y, m-1, d))`) so DST never shifts days; monthly: step month by month from the start, keep a date only when `getUTCDate() === originalDay`, until `count` dates collected (cap 48 iterations). `paymentStatus` per interface: paid amount (>0) first; else any invoice `paid` → paid via stripe; else any `open` → invoiced (first open's URL); else free.

- [ ] **Step 6: Run `npm test`, `npx tsc --noEmit`, `npm run lint`** — all pass.

- [ ] **Step 7: Commit** `Admin bookings: schema columns + pure clash/payload/series/payment logic` with the trailer.

---

### Task 2: Server helpers — day loader, emails, webhook/cancel bookkeeping

**Files:**
- Create: `lib/adminBookingQuery.ts`
- Modify: `lib/email.ts`, `lib/clientDirectory.ts`, `lib/bookingsWebhook.ts`, `lib/invoicesWebhook.ts`, `app/api/manage/[token]/cancel/route.ts`

**Interfaces — Consumes:** Task 1 types. **Produces:**
```ts
// lib/adminBookingQuery.ts
export async function loadDayContext(date: string): Promise<{
  hours: { startTime: string; endTime: string } | null;
  blockedTimes: { startTime: string; endTime: string; reason: string | null }[];
  busyBlocks: { startMinutes: number; endMinutes: number }[];
  bookings: ClashBooking[];
}>; // throws on any query error
export function toLocalMinutes(utcIso: string, date: string): number; // minutes since business-local midnight of `date`

// lib/email.ts
export async function sendAdminBookingsConfirmedEmail(p: { clientName: string; clientEmail: string; bookings: (BookingForEmail & { typeName: string })[]; details: { label: string; value: string }[] }): Promise<{ ok: true } | { ok: false; error: string }>;
export async function sendBookingCanceledEmail(p: { booking: BookingForEmail; refundedCents: number | null }): Promise<{ ok: true } | { ok: false; error: string }>;
export type { BookingForEmail }; // export the existing type

// lib/clientDirectory.ts
export type DirectoryClient = { name: string; email: string; phone: string | null };
```

- [ ] **Step 1: `lib/adminBookingQuery.ts`.** Mirror the queries at the top of `fetchOpenSlotsForDate` (`lib/availabilityQuery.ts`): `availability_rules`, that date's `availability_overrides`, `blocked_times` (select `start_time, end_time, reason`), bookings in `businessDayUtcBounds(date)` with status in `pending, confirmed` (select `id, client_name, start_time, end_time, status, pending_expires_at`), `google_busy_blocks_cache` in the same bounds. Throw any error. Resolve hours with `resolveHoursForDate` (map DB snake_case → the `AvailabilityRule`/`AvailabilityOverride` shapes exactly as `fetchOpenSlotsForDate` does — read it and copy its mapping). `toLocalMinutes`: `(Date.parse(utcIso) - Date.parse(businessLocalToUtcIso(date, "00:00"))) / 60000`, rounded. Bookings and busy blocks are converted with it (busy blocks spanning midnight clamp naturally since overlap is numeric).

- [ ] **Step 2: Emails in `lib/email.ts`.**
  - Export `BookingForEmail`.
  - `sendAdminBookingsConfirmedEmail`: same layout as `sendInvoiceBookingsConfirmedEmail` but intro `"Your ${plural ? "sessions are" : "session is"} confirmed. A calendar invitation is attached…"`, `details` passed through (the route passes e.g. `Amount paid` for already-paid, nothing for free), location `STUDIO_ADDRESS`, subject `plural ? "Your sessions are confirmed" : \`You're booked: ${typeName}\``.
  - `sendBookingCanceledEmail`: subject `Your session has been canceled: ${typeName}`, eyebrow `"Booking canceled"`, heading `"Your session has been canceled"`, intro `["Your ${typeName} session on ${when} has been canceled."]` plus, when `refundedCents`, `"A full refund of ${formatCents(refundedCents)} has been issued to your original payment method; it can take 5–10 business days to appear."`; outro `["Want to find a new time? You can book again at ${SITE_URL}/book, or simply reply to this email."]`. No `sessions` block, no attachment. Use `sendClientEmail` like the others.

- [ ] **Step 3: `lib/clientDirectory.ts`** — select and return `client_phone` as `phone` (newest booking's). Check callers still type-check (`grep -rn getConfirmedBookingClients`).

- [ ] **Step 4: Bookkeeping.**
  - `lib/bookingsWebhook.ts` `handleBookingCheckoutCompleted`: add `payment_method: "stripe"` to the update.
  - `app/api/manage/[token]/cancel/route.ts`: add `canceled_at: new Date().toISOString()` to the status update.
  - `lib/invoicesWebhook.ts` `handleInvoicePaid`: right after the `if (!data) …` block, before reading metadata: if `data.booking_id` is set, run `update({ amount_paid_cents: invoice.amount_paid, payment_method: "stripe" }).eq("id", data.booking_id).is("amount_paid_cents", null)` (log errors, don't retry). This records payment for admin-invoiced bookings; the `.is(null)` guard makes redelivery a no-op.

- [ ] **Step 5:** `npm test`, `npx tsc --noEmit`, `npm run lint`.

- [ ] **Step 6: Commit** `Admin bookings: day loader, confirmation/cancel emails, payment & cancel bookkeeping` with the trailer.

---

### Task 3: Create + list API

**Files:**
- Create: `app/api/admin/bookings/route.ts`, `lib/adminBookingInvoice.ts`

**Interfaces — Consumes:** Tasks 1–2. **Produces:**
```ts
// lib/adminBookingInvoice.ts — shared by create (Task 3) and the detail page's "Send invoice" (Task 4)
export async function invoiceAdminBookings(p: {
  bookings: { id: string; start_time: string; end_time: string; typeName: string }[];
  clientName: string; clientEmail: string; clientPhone: string | null;
  amountCentsEach: number; dueDate: string | null;
}): Promise<{ ok: true; hostedInvoiceUrl: string } | { ok: false; error: string }>;
```
`POST /api/admin/bookings` → 201 `{ ok: true, bookingIds: string[], emailSent: boolean, invoiceUrl: string | null, invoiceError: string | null }`; 400 `{ error }`; 409 `{ error, conflicts: { date, clientName, timeRange }[] }` or 409 `{ needsConfirmation: true, warnings: { date: string, warnings: ClashWarning[] }[] }`.
`GET /api/admin/bookings?status=upcoming|past|canceled&q=&typeId=&source=client|admin&page=1` → `{ bookings: AdminBookingListRow[], hasMore: boolean }` where `AdminBookingListRow = { id, client_name, client_email, start_time, end_time, status, source, series_id, typeName, payment: PaymentStatus }`.

- [ ] **Step 1: `lib/adminBookingInvoice.ts`.** Follow `app/api/admin/invoices/route.ts` lines ~216–300 exactly, minus `lineBookings`: one line item per booking, description `${formatTimeRange(start,end)} — ${typeName}`; `createInvoice({ clientName, clientEmail, bookingId: bookings[0].id, lineItems, dueDate, clientPhone, billingAddress: null })`; insert the `invoices` row (`status "open"`, `booking_id`, `hosted_invoice_url`, etc.) and `invoice_line_items`; send `sendInvoiceEmail` and `sendInvoiceSentNotification` the same way. Catch everything → `{ ok:false, error }`. Import `formatTimeRange` from wherever the invoices route imports it.

- [ ] **Step 2: `POST`.**
  1. Auth; `parseAdminBookingPayload(await request.json().catch(() => null))` → 400 with its `error`.
  2. Load the type: `appointment_types` `select("id, name, duration_minutes")` by id (no `active` filter) → 404 `"Appointment type not found."`.
  3. `dates = seriesDates(date, repeat)`. For each: `loadDayContext(d)` (catch → 500 `"Couldn't check availability."`), `findAdminBookingClashes` with `startMinutes`/`endMinutes` from `startTime`/`endTime` and `now: new Date()`.
  4. Any conflicts → 409 `{ error: "That time overlaps " + list + ".", conflicts }` where list joins `"<name>'s booking on <date> (<range>)"`. Warnings and `!force` → 409 `{ needsConfirmation: true, warnings }` (only dates with warnings).
  5. For each date, run the expired-pending cleanup update copied from `app/api/bookings/route.ts`.
  6. `seriesId = dates.length > 1 ? crypto.randomUUID() : null`. One `insert([...rows]).select("*")`; each row: type id, client fields, `start_time`/`end_time` via `businessLocalToUtcIso`, `status "confirmed"`, `source "admin"`, `notes`, `internal_notes`, `series_id`, and for `payment.kind === "paid"`: `amount_paid_cents`, `payment_method`. `23P01` → 409 `{ error: "That time was just booked by someone else. Pick another time." }`; other error → 500.
  7. Sort inserted rows by `start_time`. If `payment.kind === "invoice"`: `invoiceAdminBookings(...)`.
  8. If `sendEmail`: `sendAdminBookingsConfirmedEmail` with `details` = `[{label:"Amount paid", value: formatCents(amount)}]` for paid, `[]` otherwise (for invoiced, the invoice email carries the amount). `emailSent = result.ok`.
  9. For each row: `pushBookingToGoogleCalendar({ ...row, appointment_types: { name } })` → save `google_event_id`; then `broadcastBookingChange({ date })` per distinct date. All wrapped in try/catch, logged.
  10. 201 with the response shape above.

- [ ] **Step 3: `GET`.** Auth. Query `bookings` `select("id, client_name, client_email, start_time, end_time, status, source, series_id, amount_paid_cents, payment_method, appointment_types(name), invoices(status, hosted_invoice_url)")` (the `invoices.booking_id` FK makes the embed work). Filters: `upcoming` → `status in (confirmed, pending)` and `end_time >= now`, ascending; `past` → same statuses, `end_time < now`, descending; `canceled` → `status = canceled`, `canceled_at`/`start_time` descending. `q` → `.or(\`client_name.ilike.%${q}%,client_email.ilike.%${q}%\`)` after stripping `,()%` from `q`. `typeId`, `source` → `.eq`. Page size 50 using `.range`, request 51 to compute `hasMore`. Map to `AdminBookingListRow` with `paymentStatus`. For series bookings whose own `invoices` is empty, it is fine to show `free`/their own status — do not join series siblings here.

- [ ] **Step 4:** `npx tsc --noEmit`, `npm run lint`, `npm test`.

- [ ] **Step 5: Commit** `Admin bookings: create (free/paid/invoice, repeat, clash checks) and list API` with the trailer.

---

### Task 4: Detail actions API — edit, cancel, resend, invoice

**Files:**
- Create: `app/api/admin/bookings/[id]/route.ts` (PATCH), `app/api/admin/bookings/[id]/cancel/route.ts`, `app/api/admin/bookings/[id]/resend/route.ts`, `app/api/admin/bookings/[id]/invoice/route.ts`

All use `{ params }: { params: Promise<{ id: string }> }`. Load the booking with `select("*, appointment_types(name, duration_minutes)")`; missing → 404 `"Booking not found."`.

- [ ] **Step 1: PATCH.** `parseAdminBookingUpdate` → 400. Booking must be `confirmed` (else 409 `"Only confirmed bookings can be edited."`). If `appointmentTypeId` given, load that type (404 if missing). If `time` given: `loadDayContext(time.date)` + clashes with `ignoreBookingId: id`; conflicts → 409 `{ error }`; warnings & `!force` → 409 `{ needsConfirmation: true, warnings: [{ date, warnings }] }`. Build one `update` object (snake_case: `client_name`, `client_email`, `client_phone`, `notes`, `internal_notes`, `appointment_type_id`, `start_time`, `end_time`; `payment` object → `amount_paid_cents` + `payment_method`; `payment: null` → both null, but reject with 400 `"Stripe payments can't be cleared here."` when `payment_method === "stripe"`). `23P01` → 409 conflict. After update (select `*, appointment_types(name)`):
  - If time, type or client name changed and `google_event_id`: `deleteGoogleCalendarEvent` then push new event and save id (if no prior id, just push).
  - If time changed and `sendEmail`: `sendBookingRescheduledEmail(updated)`.
  - Broadcast old date and (if different) new date.
  - Return `{ ok: true, booking: updated, emailSent }`.
- [ ] **Step 2: cancel.** Body `{ sendEmail: boolean, refund: boolean, series: boolean }` (defaults false; validate types → 400). Targets: this booking, plus when `series && series_id` every other `confirmed` booking in that series with `start_time >= now`. For each target (only `confirmed`; if this one isn't → 409 `"This booking is already canceled."`): update `status "canceled"`, `canceled_at` now, guarded `.eq("status","confirmed")`; delete Google event; if `refund && payment_intent_id`: `stripe.refunds.create({ payment_intent })` (record `refundedCents = amount_paid_cents` on success, push to `refundErrors` on failure); if `sendEmail`: `sendBookingCanceledEmail({ booking, refundedCents })`; broadcast its date. Return `{ ok: true, canceledIds, emailsSent, refundErrors }`.
- [ ] **Step 3: resend.** Booking must be `confirmed`. `amount_paid_cents` or `discount_code` → `sendBookingPaymentConfirmedEmail(booking)`; else `sendFreeBookingConfirmedEmail(booking)`. Return `{ ok: result.ok, error? }` (502 on failure).
- [ ] **Step 4: invoice.** Body `{ amountCents: int > 0, dueDate: "YYYY-MM-DD" | null, includeSeries: boolean }`. Booking must be `confirmed` with no `amount_paid_cents`. Targets: this booking, or with `includeSeries` all future confirmed series bookings including this one. `invoiceAdminBookings(...)` → 502 `{ error }` on failure, else `{ ok: true, invoiceUrl }`.
- [ ] **Step 5:** `npx tsc --noEmit`, `npm run lint`, `npm test`.
- [ ] **Step 6: Commit** `Admin bookings: edit/reschedule, cancel (refund, series), resend, invoice API` with the trailer.

---

### Task 5: Bookings list + Book Client form + nav

**Files:**
- Modify: `app/admin/layout.tsx` (add `{ href: "/admin/bookings", label: "Bookings" }` first in `NAV_LINKS`)
- Create: `app/admin/bookings/page.tsx`, `app/admin/bookings/BookingList.tsx`, `app/admin/bookings/new/page.tsx`, `app/admin/bookings/new/AdminBookingForm.tsx`, `app/admin/bookings/PaymentBadge.tsx`

- [ ] **Step 1: `PaymentBadge.tsx`** — renders a `PaymentStatus`: `Paid $X · Cash` (method capitalised; amount omitted when null), `Invoiced` (link to URL when present, `target="_blank"`), `Free`. Plus an `Admin` badge component/prop for `source === "admin"` and a `Repeats` marker when `series_id`.
- [ ] **Step 2: list page.** `page.tsx` (server, `title: "Admin — Bookings"`) loads appointment types (`id, name`) and renders `<BookingList types={…} />` with a header row: `Bookings` heading and a **Book client** link to `/admin/bookings/new`. `BookingList.tsx` (client): tabs Upcoming/Past/Canceled, search input (debounced 300 ms), type select, source select (All/Client/Admin); fetches `GET /api/admin/bookings` with those params; renders rows (date/time via `Intl.DateTimeFormat` in `BUSINESS_TIME_ZONE`, client name + email, type, badges) each linking to `/admin/bookings/<id>`; **Load more** when `hasMore`. Loading, empty ("No bookings.") and error states.
- [ ] **Step 3: new page.** `new/page.tsx` (server): read `searchParams` (a Promise — check the Next docs) for `date, start, type, name, email, phone`; load all appointment types (`id, name, duration_minutes, price_cents, active`, ordered by name) and `getConfirmedBookingClients(getSupabaseClient())`; render `<AdminBookingForm types clients initial={…} />`.
- [ ] **Step 4: `AdminBookingForm.tsx`** (client). Fields and behaviour exactly as spec §4 "create":
  - Client name input with a suggestion dropdown (case-insensitive contains on name or email, max 8); choosing fills name/email/phone.
  - Type select (inactive suffixed ` (inactive)`); on type change or start change, `end = addMinutesToTime(start, duration)`; end stays editable.
  - Date (`type="date"`), start and end (`type="time"`, `step=300`).
  - Payment radio: Free / Already paid (amount in dollars defaulting to type price, method select) / Send invoice (amount defaulting to type price, optional due date). Convert dollars → integer cents with `Math.round(parseFloat(x) * 100)`.
  - Repeat: checkbox; when on, frequency select + count (2–12) and a preview list of `seriesDates(date, repeat)` formatted dates (import from `lib/adminBooking.ts` — it is pure).
  - Client notes, internal notes (labelled "Private notes — only you see these"), "Send confirmation email" checkbox (default checked).
  - Submit → POST. On `needsConfirmation`: show a warning panel listing each date's messages with **Book anyway** (resubmit with `force: true`) and **Change time** (dismiss). On 409 with `conflicts` or any `error`: inline error. On success: success panel `Booked <name> for <first date/time>` (+ `and N more` for a series), `Confirmation email sent` / `not sent`, invoice line (`Invoice sent` link or `Invoice failed: <error>`), links **View booking** (`/admin/bookings/<first id>`), **Book another for <name>** (`/admin/bookings/new?name&email&phone`), and **Back to bookings**. Disable submit while pending.
- [ ] **Step 5:** `npx tsc --noEmit`, `npm run lint`, `npm test`.
- [ ] **Step 6: Commit** `Admin bookings: list page, Book Client form, nav link` with the trailer.

---

### Task 6: Booking detail page

**Files:**
- Create: `app/admin/bookings/[id]/page.tsx`, `app/admin/bookings/[id]/BookingDetail.tsx`

- [ ] **Step 1: server page.** `params` Promise. Load booking `select("*, appointment_types(id, name, duration_minutes, price_cents), invoices(status, hosted_invoice_url, created_at)")` → `notFound()` if missing. Load series siblings (`series_id` set: `id, start_time, end_time, status` ordered by start) and all appointment types (for the edit form). Compute `paymentStatus`. Pass `manageUrl = ${SITE_URL}/manage/${booking_token}` (import `SITE_URL` from `@/lib/seo`) and the Stripe payment link `https://dashboard.stripe.com/payments/${payment_intent_id}` when present. Title `Admin — Booking`.
- [ ] **Step 2: `BookingDetail.tsx`** (client):
  - Summary: client name, `mailto:` email, `tel:` phone, type, date/time range, status, source badge, `PaymentBadge`, Stripe link, invoice links, client notes, private notes, created / canceled times, series siblings list (each linking to its page; current one highlighted).
  - **Copy client manage link** button (`navigator.clipboard.writeText`, shows "Copied").
  - **Edit** toggles an inline form (prefilled): client name/email/phone, type (changing it re-computes end from the start), date/start/end, client notes, private notes, "Email the client about the new time" checkbox (default checked, only shown when the time changed). PATCH only changed fields (`time` only if any of date/start/end changed). Same warning panel / Book anyway flow as the create form (`force: true`). On success `router.refresh()`.
  - **Record payment** (amount defaulting to type price, method) → PATCH `{ payment }`; **Clear payment** (only when method isn't stripe) → PATCH `{ payment: null }`.
  - **Send invoice** (only when unpaid): amount default type price, due date, "Include the rest of the series" checkbox when in a series → POST `/invoice`; show the link.
  - **Resend confirmation** → POST `/resend`; show sent / failed.
  - **Cancel booking** opens an inline confirm panel: "Email the client" (checked), "Refund $X to their card" (checked; only when `payment_intent_id`), and for series "This booking only" / "This and all future bookings in the series" radio; **Confirm cancel** → POST `/cancel`; show refund errors if any; `router.refresh()`.
  - Hide Edit/payment/invoice/resend/cancel when the booking is canceled.
- [ ] **Step 3:** `npx tsc --noEmit`, `npm run lint`, `npm test`.
- [ ] **Step 4: Commit** `Admin bookings: detail page with edit, payment, invoice, resend, cancel` with the trailer.

---

### Task 7: Quick-book links + full verification

**Files:**
- Modify: `app/admin/availability/DayView.tsx`, `app/admin/clients/ClientDirectoryList.tsx`, `app/admin/clients/page.tsx`

- [ ] **Step 1: DayView.** Each booking `<li>` content wrapped in `<Link href={\`/admin/bookings/${booking.id}\`}>`. Each open slot gets a small **Book** link to `/admin/bookings/new?date=<date>&start=<slot.startTime>&type=<appointmentTypeId>`. Under the open-slots heading add **Book a custom time** → `/admin/bookings/new?date=<date>` (plus `&type=` when a type is selected). Use the date variable the component already holds (read the file to find it).
- [ ] **Step 2: Clients.** Add `id` to each `ClientBooking` (select `id` in `app/admin/clients/page.tsx`) and link each listed booking to `/admin/bookings/<id>`. Add a **Book again** link per client → `/admin/bookings/new?name=…&email=…&phone=…` (`URLSearchParams`, phone omitted when null).
- [ ] **Step 3: Verify.** `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build` — all clean. `git diff main --stat` to confirm only planned files changed (plus `docs/`).
- [ ] **Step 4: Commit** `Admin bookings: quick-book links from day view and clients` with the trailer.

---

## Deploy (controller + owner, after all tasks and final review)

1. Owner runs the Task 1 SQL in the Supabase SQL editor (production project).
2. Merge `admin-booking` into `main`, push (owner pushes if the push is denied), Vercel deploys.
3. Live check with a test booking under the owner's own email: book (email off) → appears in list, day view, Google Calendar; reschedule; record payment; cancel with email on; book a 2-week repeat and cancel the series.
