# Direct Invoices (no Stripe) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner send invoices that clients pay directly (Zelle, Venmo, check, bank transfer) with zero processing fees, tracked end to end in the admin. That covers partial payments and deposits, booking on payment, receipts, automatic reminders, a client "I've sent payment" button, and a tax CSV export.

**Architecture:** Direct invoices are rows in the existing `invoices` table with `payment_provider = 'direct'`. They get their own number (`ZKJ-0001`), an unguessable public token and a server-rendered page at `/invoice/<token>`. That page URL is stored in the existing `hosted_invoice_url` column, so every existing "View invoice" link (booking detail, client history, payment badge, list) works unchanged. Payments are rows in `invoice_payments`. Booking-on-payment reuses the Stripe webhook's logic, which is extracted into `lib/invoiceBookings.ts`. Decision logic lives in pure functions (`lib/directInvoices.ts`, `lib/paymentSettings.ts`) unit-tested with vitest, following this repo's convention: no mocked route tests exist here, and glue code is verified by `tsc`, lint, build and the live check.

**Tech Stack:** Next.js 16.3 App Router, React 19, Supabase (service-role client, PostgREST), Resend emails via `lib/email.ts` + `lib/emailLayout.ts`, vitest, Tailwind, GitHub Actions cron.

**Spec:** `docs/superpowers/specs/2026-12-10-direct-invoices-design.md`

## Global Constraints

- Read `node_modules/next/dist/docs/` for any Next.js API you touch (AGENTS.md: "This is NOT the Next.js you know"). Route handler `params` is a `Promise` (`{ params }: { params: Promise<{ id: string }> }`), as in existing routes.
- Every `app/admin/**/page.tsx` must start its default export with exactly `if (!(await requireAdmin())) return null;` before any `getSupabaseClient(`, `await params` or `await searchParams` (enforced by `tests/adminPageAuth.test.ts`).
- Every `/api/admin/*` handler starts with `if (!(await requireAdmin())) return Response.json({ error: "Unauthorized." }, { status: 401 });`.
- Bank routing/account numbers must **never** appear in any email. They are rendered only on `/invoice/[token]` and `/admin/payment-details`.
- Direct payment methods offered to clients: exactly `zelle`, `venmo`, `check`, `bank_transfer`. Recorded payment methods: those plus `cash`, `other`.
- Direct invoice numbers: `ZKJ-` + 4-digit zero-padded sequence (`ZKJ-0001`).
- Public token: 32 random bytes, base64url (43 chars).
- Reminder kinds: `before_due` (3 days before due), `overdue_1` (1 day after), `overdue_7` (7 days after). Paused while a client payment report is open.
- Default due date for direct invoices when left blank: 30 days from today (business timezone, `America/Chicago`).
- Max 3 open client payment reports per invoice. The form warns when Venmo is offered on an invoice over $500.
- Money is integer cents everywhere. Format with `formatCents` from `lib/format.ts`.
- Business "today" = `utcIsoToBusinessDate(new Date().toISOString())` from `lib/scheduling.ts`.
- Commit after every task. End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and **check that trailer on every commit** (implementers have pasted their own model names before).
- Run `npm test` and `npm run lint` before each commit; run `npx tsc --noEmit` whenever a task touches more than one file.
- Do not push. The owner runs the SQL first (see Task 15).

## Deviations from the spec (decided while planning)

- No `total_cents` column: direct invoices store `invoice_line_items` like Stripe ones, and totals are summed from them everywhere (same as today's list, dashboard and client history).
- No `memo` column: direct invoices use the same fixed thank-you copy as Stripe invoices.
- `source_lines jsonb` (the raw form lines) and `client_phone` / `booking_notes` / `location` columns are added so edit and duplicate can re-fill the form.
- Tests are pure-function unit tests (repo convention). Each route's decisions are pulled into tested helpers (`shouldBookLines`, `directEditMode`, `canVoidDirect`, `parsePaymentReport`, `pickReminder`, …).
- Linked bookings are marked paid (amount + method of the completing payment) only when the invoice is paid **in full**. Undoing a payment that drops it below full clears them again.

## File map

**Create**
- `supabase/migrations/2026-12-10-direct-invoices.sql`: the migration the owner runs (also appended to `supabase/schema.sql`)
- `lib/directInvoices.ts`: pure: types, method labels, summary/status, thresholds, parsers, reminder picker, CSV, URL helper
- `lib/paymentSettings.ts`: pure: settings type, row mapping, validation (incl. ABA checksum), configured methods, default provider, email-safe method lines, masking
- `lib/paymentSettingsStore.ts`: server: `getPaymentSettings`, `savePaymentSettings`
- `lib/invoiceBookings.ts`: server: booking-on-payment + booking paid/clear helpers (extracted from `lib/invoicesWebhook.ts`)
- `lib/invoicePayload.ts`: server: create/edit payload parsing + line-item label folding (extracted from `app/api/admin/invoices/route.ts`)
- `lib/directInvoiceStore.ts`: server: create/load/record/undo/void/edit/send for direct invoices
- `lib/invoiceReminders.ts`: server: `sendDueInvoiceReminders`
- `app/admin/payment-details/page.tsx`, `app/admin/payment-details/PaymentDetailsForm.tsx`
- `app/api/admin/payment-settings/route.ts`
- `app/api/admin/invoices/[id]/route.ts` (PATCH edit)
- `app/api/admin/invoices/[id]/payments/route.ts` (POST), `app/api/admin/invoices/[id]/payments/[paymentId]/route.ts` (DELETE)
- `app/api/admin/invoices/[id]/reports/dismiss/route.ts`
- `app/api/admin/invoices/payments-export/route.ts`
- `app/invoice/[token]/page.tsx`, `app/invoice/[token]/CopyButton.tsx`, `app/invoice/[token]/InvoicePageActions.tsx`
- `app/api/invoice/[token]/report/route.ts`
- `app/api/cron/send-invoice-reminders/route.ts`, `.github/workflows/send-invoice-reminders.yml`
- `app/admin/invoices/DirectInvoiceFields.tsx`, `app/admin/invoices/DirectInvoicePanel.tsx`
- Tests: `tests/directInvoices.test.ts`, `tests/paymentSettings.test.ts`, `tests/directInvoicesSchema.test.ts`

**Modify**
- `supabase/schema.sql`, `lib/invoicesWebhook.ts`, `app/api/admin/invoices/route.ts`, `app/api/admin/invoices/[id]/void/route.ts`, `app/api/admin/invoices/[id]/resend/route.ts`
- `lib/email.ts` (4 new senders), `lib/adminBooking.ts` (methods + cancel message), `lib/adminBookingInvoice.ts` (direct branch + cancel branch)
- `app/admin/AdminNav.tsx`, `app/admin/invoices/page.tsx`, `app/admin/invoices/InvoiceList.tsx`, `app/admin/invoices/InvoiceForm.tsx`
- `app/admin/bookings/new/PaymentFields.tsx`, `app/admin/bookings/new/AdminBookingForm.tsx`, `app/admin/bookings/new/page.tsx`, `app/admin/bookings/[id]/PaymentPanel.tsx`, `app/admin/bookings/[id]/BookingDetail.tsx`, `app/admin/bookings/[id]/page.tsx`, `app/admin/bookings/PaymentBadge.tsx`, `app/api/admin/bookings/route.ts`, `app/api/admin/bookings/[id]/invoice/route.ts`
- `app/admin/page.tsx` (Today), `app/admin/clients/[bookingId]/page.tsx`
- `next.config.ts` (headers for `/invoice/*`), `app/globals.css` (print)

---

### Task 1: Database migration

**Files:**
- Create: `supabase/migrations/2026-12-10-direct-invoices.sql`
- Modify: `supabase/schema.sql` (append the same SQL at the end)
- Test: `tests/directInvoicesSchema.test.ts`

**Interfaces:**
- Produces tables/columns used by every later task: `invoices.payment_provider | invoice_number | public_token | payment_methods | line_bookings | source_lines | client_phone | booking_notes | location | deposit_cents | auto_reminders | paid_at | line_bookings_booked_at`; tables `invoice_payments`, `invoice_reminders`, `invoice_payment_reports`, `payment_settings`; RPC `next_direct_invoice_number()`; `bookings.payment_method` allows `zelle`, `bank_transfer`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/directInvoicesSchema.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// The owner pastes the migration file into Supabase; schema.sql is the
// full record. They must not drift apart.
describe("direct invoices migration", () => {
  const migration = readFileSync("supabase/migrations/2026-12-10-direct-invoices.sql", "utf8").trim();
  const schema = readFileSync("supabase/schema.sql", "utf8");

  it("is appended to schema.sql verbatim", () => {
    expect(schema).toContain(migration);
  });

  it("reloads the PostgREST schema cache", () => {
    expect(migration).toContain("notify pgrst, 'reload schema';");
  });

  it("keeps payment_settings and payments private (RLS on)", () => {
    for (const table of ["invoice_payments", "invoice_reminders", "invoice_payment_reports", "payment_settings"]) {
      expect(migration).toContain(`alter table ${table} enable row level security;`);
    }
  });
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npx vitest run tests/directInvoicesSchema.test.ts`
Expected: FAIL, ENOENT for the migration file.

- [ ] **Step 3: Write the migration**

```sql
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
```

Append the identical text to the end of `supabase/schema.sql`, preceded by one blank line.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx vitest run tests/directInvoicesSchema.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/2026-12-10-direct-invoices.sql supabase/schema.sql tests/directInvoicesSchema.test.ts
git commit -m "Add direct invoices schema migration

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Pure direct-invoice core (`lib/directInvoices.ts`)

**Files:**
- Create: `lib/directInvoices.ts`
- Test: `tests/directInvoices.test.ts`

**Interfaces:**
- Consumes: `formatCents` (`lib/format.ts`), `SITE_URL` (`lib/seo.ts`).
- Produces (later tasks import these exact names):
  - `DIRECT_METHODS`, `type DirectMethod`, `RECORD_METHODS`, `type RecordMethod`, `METHOD_LABELS`, `type InvoiceProvider`
  - `REMINDER_KINDS`, `type ReminderKind`, `MAX_OPEN_REPORTS = 3`, `VENMO_WARNING_CENTS = 50_000`, `DEFAULT_DUE_DAYS = 30`
  - `type LineBookingInput = { appointmentTypeId: string; date: string; startTime: string }`
  - `type SourceLine = { description: string; date: string | null; amountCents: number; booking: LineBookingInput | null }`
  - `type PendingBooking = { appointmentTypeId: string; date: string; startTime: string; clientPhone: string; notes: string; location: string }`
  - `sumCents(rows): number`
  - `type DirectSummary = { status: "void" | "paid" | "partial" | "open"; paidCents: number; balanceCents: number; overdue: boolean }`
  - `summarizeDirectInvoice({ status, totalCents, paidCents, dueDate, today }): DirectSummary`
  - `bookingThresholdReached(paidCents, depositCents): boolean`
  - `shouldBookLines({ paidCents, depositCents, lineBookingsBookedAt, lineBookingCount }): boolean`
  - `addDaysToDate(date, days): string`
  - `type RecordPaymentInput`, `parseRecordPayment(body, balanceCents, today)`
  - `type DirectOptions = { methods: DirectMethod[]; depositCents: number | null; autoReminders: boolean }`, `parseDirectOptions(raw, totalCents, configured)`
  - `type DirectEditMode = "full" | "limited"`, `directEditMode({ paymentCount, lineBookingsBookedAt })`
  - `type LimitedEdit = { dueDate?: string; methods?: DirectMethod[]; autoReminders?: boolean }`, `parseLimitedEdit(body, configured)`
  - `canVoidDirect({ status, paymentCount }): { ok: true } | { ok: false; error: string }`
  - `type PaymentReportInput`, `parsePaymentReport(body, allowed)`
  - `pickReminder({ dueDate, today, createdOn, sent, paused }): ReminderKind | null`
  - `type PaymentCsvRow`, `paymentsCsv(rows): string`
  - `invoicePageUrl(token): string`
  - `pendingFromDirectInvoice({ line_bookings, client_phone, booking_notes, location }, fallbackLocation): PendingBooking[]`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/directInvoices.test.ts
import { describe, expect, it } from "vitest";
import {
  addDaysToDate,
  bookingThresholdReached,
  canVoidDirect,
  directEditMode,
  invoicePageUrl,
  parseDirectOptions,
  parseLimitedEdit,
  parsePaymentReport,
  parseRecordPayment,
  paymentsCsv,
  pendingFromDirectInvoice,
  pickReminder,
  shouldBookLines,
  sumCents,
  summarizeDirectInvoice,
} from "@/lib/directInvoices";

const TODAY = "2026-12-10";

describe("sumCents", () => {
  it("sums and tolerates null", () => {
    expect(sumCents([{ amount_cents: 100 }, { amount_cents: 250 }])).toBe(350);
    expect(sumCents(null)).toBe(0);
  });
});

describe("summarizeDirectInvoice", () => {
  const base = { status: "open", totalCents: 120000, paidCents: 0, dueDate: "2026-12-20", today: TODAY };
  it("open with full balance", () => {
    expect(summarizeDirectInvoice(base)).toEqual({ status: "open", paidCents: 0, balanceCents: 120000, overdue: false });
  });
  it("partial", () => {
    expect(summarizeDirectInvoice({ ...base, paidCents: 60000 })).toMatchObject({ status: "partial", balanceCents: 60000 });
  });
  it("paid when balance hits zero even if status lags", () => {
    expect(summarizeDirectInvoice({ ...base, paidCents: 120000 })).toMatchObject({ status: "paid", balanceCents: 0 });
  });
  it("overdue only after the due date, never when paid or void", () => {
    expect(summarizeDirectInvoice({ ...base, dueDate: "2026-12-09" }).overdue).toBe(true);
    expect(summarizeDirectInvoice({ ...base, dueDate: TODAY }).overdue).toBe(false);
    expect(summarizeDirectInvoice({ ...base, dueDate: "2026-12-09", status: "void" })).toMatchObject({ status: "void", overdue: false });
  });
});

describe("booking threshold", () => {
  it("needs a payment; deposit sets the bar", () => {
    expect(bookingThresholdReached(0, null)).toBe(false);
    expect(bookingThresholdReached(1, null)).toBe(true);
    expect(bookingThresholdReached(29999, 30000)).toBe(false);
    expect(bookingThresholdReached(30000, 30000)).toBe(true);
  });
  it("books exactly once", () => {
    const p = { paidCents: 30000, depositCents: 30000, lineBookingsBookedAt: null, lineBookingCount: 2 };
    expect(shouldBookLines(p)).toBe(true);
    expect(shouldBookLines({ ...p, lineBookingsBookedAt: "2026-12-10T00:00:00Z" })).toBe(false);
    expect(shouldBookLines({ ...p, lineBookingCount: 0 })).toBe(false);
  });
});

describe("addDaysToDate", () => {
  it("crosses month and year", () => {
    expect(addDaysToDate("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysToDate("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("parseRecordPayment", () => {
  const ok = { amountCents: 50000, method: "zelle", receivedOn: TODAY, note: " first half ", sendReceipt: true };
  it("parses", () => {
    expect(parseRecordPayment(ok, 120000, TODAY)).toEqual({
      amountCents: 50000, method: "zelle", receivedOn: TODAY, note: "first half", sendReceipt: true,
    });
  });
  it("rejects overpayment, bad method, future date, long note", () => {
    expect(parseRecordPayment({ ...ok, amountCents: 120001 }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, method: "stripe" }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, receivedOn: "2026-12-11" }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, note: "x".repeat(301) }, 120000, TODAY)).toHaveProperty("error");
  });
  it("defaults sendReceipt to true", () => {
    const { sendReceipt: _omit, ...rest } = ok;
    expect(parseRecordPayment(rest, 120000, TODAY)).toMatchObject({ sendReceipt: true });
  });
});

describe("parseDirectOptions", () => {
  const configured = ["zelle", "check", "bank_transfer"] as const;
  it("parses and dedupes", () => {
    expect(parseDirectOptions({ methods: ["zelle", "zelle", "check"], depositCents: 30000, autoReminders: false }, 120000, [...configured]))
      .toEqual({ methods: ["zelle", "check"], depositCents: 30000, autoReminders: false });
  });
  it("requires a configured method and a sane deposit", () => {
    expect(parseDirectOptions({ methods: [] }, 1000, [...configured])).toHaveProperty("error");
    expect(parseDirectOptions({ methods: ["venmo"] }, 1000, [...configured])).toHaveProperty("error");
    expect(parseDirectOptions({ methods: ["zelle"], depositCents: 1001 }, 1000, [...configured])).toHaveProperty("error");
  });
  it("defaults autoReminders on and deposit off", () => {
    expect(parseDirectOptions({ methods: ["zelle"] }, 1000, [...configured])).toEqual({ methods: ["zelle"], depositCents: null, autoReminders: true });
  });
});

describe("edit rules", () => {
  it("full edit only with no payments and nothing booked", () => {
    expect(directEditMode({ paymentCount: 0, lineBookingsBookedAt: null })).toBe("full");
    expect(directEditMode({ paymentCount: 1, lineBookingsBookedAt: null })).toBe("limited");
    expect(directEditMode({ paymentCount: 0, lineBookingsBookedAt: "2026-12-10T00:00:00Z" })).toBe("limited");
  });
  it("limited edit parses only provided fields", () => {
    expect(parseLimitedEdit({ autoReminders: false }, ["zelle"])).toEqual({ autoReminders: false });
    expect(parseLimitedEdit({ dueDate: "2027-01-05", methods: ["zelle"] }, ["zelle"])).toEqual({ dueDate: "2027-01-05", methods: ["zelle"] });
    expect(parseLimitedEdit({ methods: ["venmo"] }, ["zelle"])).toHaveProperty("error");
    expect(parseLimitedEdit({}, ["zelle"])).toHaveProperty("error");
  });
  it("void only while open with no payments", () => {
    expect(canVoidDirect({ status: "open", paymentCount: 0 })).toEqual({ ok: true });
    expect(canVoidDirect({ status: "open", paymentCount: 1 }).ok).toBe(false);
    expect(canVoidDirect({ status: "paid", paymentCount: 0 }).ok).toBe(false);
  });
});

describe("parsePaymentReport", () => {
  const allowed = ["zelle", "check"] as const;
  it("parses", () => {
    expect(parsePaymentReport({ method: "zelle", amountCents: 60000, note: " sent from Jane's account " }, [...allowed]))
      .toEqual({ kind: "report", method: "zelle", amountCents: 60000, note: "sent from Jane's account" });
  });
  it("flags the honeypot as spam", () => {
    expect(parsePaymentReport({ method: "zelle", website: "http://spam" }, [...allowed])).toEqual({ kind: "spam" });
  });
  it("rejects methods the invoice doesn't offer", () => {
    expect(parsePaymentReport({ method: "venmo" }, [...allowed])).toHaveProperty("error");
  });
});

describe("pickReminder", () => {
  const base = { dueDate: "2026-12-20", createdOn: "2026-12-01", sent: [], paused: false };
  it("before_due from 3 days before", () => {
    expect(pickReminder({ ...base, today: "2026-12-16" })).toBeNull();
    expect(pickReminder({ ...base, today: "2026-12-17" })).toBe("before_due");
  });
  it("skips before_due when created inside the window", () => {
    expect(pickReminder({ ...base, createdOn: "2026-12-18", today: "2026-12-18" })).toBeNull();
  });
  it("overdue_1 the day after due, overdue_7 a week after", () => {
    expect(pickReminder({ ...base, today: "2026-12-21", sent: ["before_due"] })).toBe("overdue_1");
    expect(pickReminder({ ...base, today: "2026-12-27", sent: ["before_due", "overdue_1"] })).toBe("overdue_7");
  });
  it("sends only the latest applicable kind and never repeats", () => {
    expect(pickReminder({ ...base, today: "2026-12-30" })).toBe("overdue_7");
    expect(pickReminder({ ...base, today: "2026-12-22", sent: ["overdue_1"] })).toBeNull();
    expect(pickReminder({ ...base, today: "2027-01-30", sent: ["overdue_7"] })).toBeNull();
  });
  it("pauses", () => {
    expect(pickReminder({ ...base, today: "2026-12-21", paused: true })).toBeNull();
  });
});

describe("paymentsCsv", () => {
  it("quotes, neutralizes formulas, formats amounts", () => {
    const csv = paymentsCsv([
      { receivedOn: "2026-12-10", invoiceNumber: "ZKJ-0001", clientName: "Smith, Jane", method: "zelle", amountCents: 60050, note: "=HYPERLINK(1)" },
    ]);
    expect(csv).toBe(
      "Date received,Invoice,Client,Method,Amount,Note\r\n" +
        '2026-12-10,ZKJ-0001,"Smith, Jane",Zelle,600.50,\'=HYPERLINK(1)\r\n',
    );
  });
});

describe("urls and pending bookings", () => {
  it("builds the invoice page url", () => {
    expect(invoicePageUrl("abc")).toBe("https://zkjfilms.com/invoice/abc");
  });
  it("maps stored line bookings to pending bookings", () => {
    expect(
      pendingFromDirectInvoice(
        { line_bookings: [{ appointmentTypeId: "t1", date: "2026-12-20", startTime: "10:00" }], client_phone: null, booking_notes: "bring props", location: null },
        "Studio",
      ),
    ).toEqual([{ appointmentTypeId: "t1", date: "2026-12-20", startTime: "10:00", clientPhone: "", notes: "bring props", location: "Studio" }]);
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx vitest run tests/directInvoices.test.ts`
Expected: FAIL, cannot resolve `@/lib/directInvoices`.

- [ ] **Step 3: Implement `lib/directInvoices.ts`**

```ts
// Pure logic for direct (no-Stripe) invoices — safe to import from client
// components. Anything touching Supabase, email or crypto lives in
// lib/directInvoiceStore.ts.
import { formatCents } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";

export const DIRECT_METHODS = ["zelle", "venmo", "check", "bank_transfer"] as const;
export type DirectMethod = (typeof DIRECT_METHODS)[number];
export const RECORD_METHODS = ["zelle", "venmo", "check", "bank_transfer", "cash", "other"] as const;
export type RecordMethod = (typeof RECORD_METHODS)[number];
export const METHOD_LABELS: Record<RecordMethod, string> = {
  zelle: "Zelle",
  venmo: "Venmo",
  check: "Check",
  bank_transfer: "Bank transfer",
  cash: "Cash",
  other: "Other",
};
export type InvoiceProvider = "stripe" | "direct";

export const REMINDER_KINDS = ["before_due", "overdue_1", "overdue_7"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const MAX_OPEN_REPORTS = 3;
export const VENMO_WARNING_CENTS = 50_000;
export const DEFAULT_DUE_DAYS = 30;

export type LineBookingInput = { appointmentTypeId: string; date: string; startTime: string };
// One line as the admin typed it (before the date/time label is folded
// into the description) — stored so edit and duplicate can re-fill the form.
export type SourceLine = {
  description: string;
  date: string | null;
  amountCents: number;
  booking: LineBookingInput | null;
};
export type PendingBooking = {
  appointmentTypeId: string;
  date: string;
  startTime: string;
  clientPhone: string;
  notes: string;
  location: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

export function sumCents(rows: { amount_cents: number }[] | null | undefined): number {
  return (rows ?? []).reduce((sum, r) => sum + r.amount_cents, 0);
}

export type DirectSummary = {
  status: "void" | "paid" | "partial" | "open";
  paidCents: number;
  balanceCents: number;
  overdue: boolean;
};

export function summarizeDirectInvoice(p: {
  status: string;
  totalCents: number;
  paidCents: number;
  dueDate: string | null;
  today: string;
}): DirectSummary {
  const balanceCents = Math.max(0, p.totalCents - p.paidCents);
  if (p.status === "void") return { status: "void", paidCents: p.paidCents, balanceCents, overdue: false };
  if (p.status === "paid" || (p.totalCents > 0 && balanceCents === 0)) {
    return { status: "paid", paidCents: p.paidCents, balanceCents: 0, overdue: false };
  }
  return {
    status: p.paidCents > 0 ? "partial" : "open",
    paidCents: p.paidCents,
    balanceCents,
    overdue: p.dueDate !== null && p.dueDate < p.today,
  };
}

export function bookingThresholdReached(paidCents: number, depositCents: number | null): boolean {
  if (paidCents <= 0) return false;
  return depositCents === null ? true : paidCents >= depositCents;
}

export function shouldBookLines(p: {
  paidCents: number;
  depositCents: number | null;
  lineBookingsBookedAt: string | null;
  lineBookingCount: number;
}): boolean {
  return p.lineBookingCount > 0 && p.lineBookingsBookedAt === null && bookingThresholdReached(p.paidCents, p.depositCents);
}

export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export type RecordPaymentInput = {
  amountCents: number;
  method: RecordMethod;
  receivedOn: string;
  note: string | null;
  sendReceipt: boolean;
};

export function parseRecordPayment(body: unknown, balanceCents: number, today: string): RecordPaymentInput | { error: string } {
  if (!isRec(body)) return { error: "Invalid payment." };
  if (!posInt(body.amountCents)) return { error: "Enter a payment amount." };
  if (body.amountCents > balanceCents) return { error: `That's more than the ${formatCents(balanceCents)} still due.` };
  if (typeof body.method !== "string" || !(RECORD_METHODS as readonly string[]).includes(body.method)) {
    return { error: "Choose how it was paid." };
  }
  if (typeof body.receivedOn !== "string" || !DATE_RE.test(body.receivedOn)) return { error: "Enter the date it arrived." };
  if (body.receivedOn > today) return { error: "The received date can't be in the future." };
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 300) return { error: "Keep the note under 300 characters." };
  return {
    amountCents: body.amountCents,
    method: body.method as RecordMethod,
    receivedOn: body.receivedOn,
    note: note || null,
    sendReceipt: body.sendReceipt !== false,
  };
}

function parseMethods(raw: unknown, configured: DirectMethod[]): DirectMethod[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "Choose at least one payment method." };
  const out: DirectMethod[] = [];
  for (const m of raw) {
    if (typeof m !== "string" || !(DIRECT_METHODS as readonly string[]).includes(m)) return { error: "Invalid payment method." };
    if (!configured.includes(m as DirectMethod)) {
      return { error: `Set up ${METHOD_LABELS[m as DirectMethod]} in Payment details first.` };
    }
    if (!out.includes(m as DirectMethod)) out.push(m as DirectMethod);
  }
  if (out.length === 0) return { error: "Choose at least one payment method." };
  return out;
}

export type DirectOptions = { methods: DirectMethod[]; depositCents: number | null; autoReminders: boolean };

export function parseDirectOptions(raw: unknown, totalCents: number, configured: DirectMethod[]): DirectOptions | { error: string } {
  if (!isRec(raw)) return { error: "Choose at least one payment method." };
  const methods = parseMethods(raw.methods, configured);
  if ("error" in methods) return methods;
  let depositCents: number | null = null;
  if (raw.depositCents !== undefined && raw.depositCents !== null) {
    if (!posInt(raw.depositCents)) return { error: "Enter a valid deposit." };
    if (raw.depositCents > totalCents) return { error: "The deposit can't be more than the total." };
    depositCents = raw.depositCents;
  }
  return { methods, depositCents, autoReminders: raw.autoReminders !== false };
}

export type DirectEditMode = "full" | "limited";

export function directEditMode(p: { paymentCount: number; lineBookingsBookedAt: string | null }): DirectEditMode {
  return p.paymentCount === 0 && p.lineBookingsBookedAt === null ? "full" : "limited";
}

export type LimitedEdit = { dueDate?: string; methods?: DirectMethod[]; autoReminders?: boolean };

export function parseLimitedEdit(body: unknown, configured: DirectMethod[]): LimitedEdit | { error: string } {
  if (!isRec(body)) return { error: "Invalid change." };
  const out: LimitedEdit = {};
  if (body.dueDate !== undefined) {
    if (typeof body.dueDate !== "string" || !DATE_RE.test(body.dueDate)) return { error: "Invalid due date." };
    out.dueDate = body.dueDate;
  }
  if (body.methods !== undefined) {
    const methods = parseMethods(body.methods, configured);
    if ("error" in methods) return methods;
    out.methods = methods;
  }
  if (body.autoReminders !== undefined) {
    if (typeof body.autoReminders !== "boolean") return { error: "Invalid reminders setting." };
    out.autoReminders = body.autoReminders;
  }
  if (Object.keys(out).length === 0) return { error: "Nothing to change." };
  return out;
}

export function canVoidDirect(p: { status: string; paymentCount: number }): { ok: true } | { ok: false; error: string } {
  if (p.status !== "open") return { ok: false, error: "Only an open invoice can be voided." };
  if (p.paymentCount > 0) {
    return { ok: false, error: "This invoice has payments recorded — undo them first if you really want to void it." };
  }
  return { ok: true };
}

export type PaymentReportInput =
  | { kind: "report"; method: DirectMethod; amountCents: number | null; note: string | null }
  | { kind: "spam" };

export function parsePaymentReport(body: unknown, allowed: DirectMethod[]): PaymentReportInput | { error: string } {
  if (!isRec(body)) return { error: "Invalid request." };
  // Hidden form field real people never fill in.
  if (typeof body.website === "string" && body.website.trim()) return { kind: "spam" };
  if (typeof body.method !== "string" || !allowed.includes(body.method as DirectMethod)) {
    return { error: "Choose how you paid." };
  }
  let amountCents: number | null = null;
  if (body.amountCents !== undefined && body.amountCents !== null) {
    if (!posInt(body.amountCents)) return { error: "Enter a valid amount, or leave it blank." };
    amountCents = body.amountCents;
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  return { kind: "report", method: body.method as DirectMethod, amountCents, note: note || null };
}

// Only the latest applicable reminder is sent; once a later kind has gone
// out, earlier kinds never will.
export function pickReminder(p: {
  dueDate: string;
  today: string;
  createdOn: string;
  sent: ReminderKind[];
  paused: boolean;
}): ReminderKind | null {
  if (p.paused) return null;
  const sent = new Set(p.sent);
  if (sent.has("overdue_7")) return null;
  if (p.today >= addDaysToDate(p.dueDate, 7)) return "overdue_7";
  if (sent.has("overdue_1")) return null;
  if (p.today >= addDaysToDate(p.dueDate, 1)) return "overdue_1";
  if (sent.has("before_due")) return null;
  const beforeOn = addDaysToDate(p.dueDate, -3);
  if (p.today >= beforeOn && p.createdOn <= beforeOn) return "before_due";
  return null;
}

export type PaymentCsvRow = {
  receivedOn: string;
  invoiceNumber: string | null;
  clientName: string;
  method: RecordMethod;
  amountCents: number;
  note: string | null;
};

function csvCell(value: string): string {
  // A leading =, +, - or @ makes spreadsheets run the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function paymentsCsv(rows: PaymentCsvRow[]): string {
  const lines = [["Date received", "Invoice", "Client", "Method", "Amount", "Note"].join(",")];
  for (const r of rows) {
    lines.push(
      [r.receivedOn, r.invoiceNumber ?? "", r.clientName, METHOD_LABELS[r.method], (r.amountCents / 100).toFixed(2), r.note ?? ""]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function invoicePageUrl(token: string): string {
  return `${SITE_URL}/invoice/${token}`;
}

export function pendingFromDirectInvoice(
  inv: { line_bookings: LineBookingInput[]; client_phone: string | null; booking_notes: string | null; location: string | null },
  fallbackLocation: string,
): PendingBooking[] {
  return inv.line_bookings.map((b) => ({
    appointmentTypeId: b.appointmentTypeId,
    date: b.date,
    startTime: b.startTime,
    clientPhone: inv.client_phone ?? "",
    notes: inv.booking_notes ?? "",
    location: inv.location ?? fallbackLocation,
  }));
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run tests/directInvoices.test.ts`
Expected: PASS. If `paymentsCsv` fails on the note cell: `'=HYPERLINK(1)` contains no comma or quote, so it is not quoted. Expected output is exactly as in the test.

- [ ] **Step 5: Commit**

```bash
git add lib/directInvoices.ts tests/directInvoices.test.ts
git commit -m "Add pure direct-invoice logic: status, thresholds, parsers, reminders, CSV

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Payment details (settings logic, store, admin page)

**Files:**
- Create: `lib/paymentSettings.ts`, `lib/paymentSettingsStore.ts`, `app/api/admin/payment-settings/route.ts`, `app/admin/payment-details/page.tsx`, `app/admin/payment-details/PaymentDetailsForm.tsx`
- Modify: `app/admin/AdminNav.tsx` (Paperwork group)
- Test: `tests/paymentSettings.test.ts`

**Interfaces:**
- Consumes: `DirectMethod`, `InvoiceProvider`, `METHOD_LABELS` from Task 2.
- Produces:
  - `type PaymentSettings = { zelleContact: string | null; venmoHandle: string | null; checkPayableTo: string | null; checkMailAddress: string | null; bankName: string | null; bankAccountName: string | null; routingNumber: string | null; accountNumber: string | null; accountType: "checking" | "savings" | null; extraInstructions: string | null; defaultInvoiceProvider: InvoiceProvider | null }`
  - `EMPTY_PAYMENT_SETTINGS`, `rowToSettings(row)`, `settingsToRow(s)`, `parsePaymentSettings(body)`, `configuredMethods(s): DirectMethod[]`, `defaultInvoiceProvider(s): InvoiceProvider`, `maskAccount(n)`, `isValidRoutingNumber(n)`, `directMethodEmailLines(methods, s, invoiceNumber): string[]`
  - `type PaymentSetup = { configuredMethods: DirectMethod[]; defaultProvider: InvoiceProvider }`, `paymentSetupOf(s): PaymentSetup` (what client components receive; never the numbers)
  - Server: `getPaymentSettings(supabase?): Promise<PaymentSettings>` (throws on DB error), `savePaymentSettings(s, supabase?): Promise<void>`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/paymentSettings.test.ts
import { describe, expect, it } from "vitest";
import {
  EMPTY_PAYMENT_SETTINGS,
  configuredMethods,
  defaultInvoiceProvider,
  directMethodEmailLines,
  isValidRoutingNumber,
  maskAccount,
  parsePaymentSettings,
  paymentSetupOf,
  rowToSettings,
  settingsToRow,
} from "@/lib/paymentSettings";

const full = {
  ...EMPTY_PAYMENT_SETTINGS,
  zelleContact: "pay@example.com",
  venmoHandle: "zach-photo",
  checkPayableTo: "Zach K. Johnson",
  checkMailAddress: "2101 W Broadway Ave, Suite 208, Columbia, MO 65203",
  bankName: "Example Bank",
  bankAccountName: "Zach K. Johnson",
  routingNumber: "011000015",
  accountNumber: "123456789",
  accountType: "checking" as const,
};

describe("routing numbers", () => {
  it("checks the ABA checksum", () => {
    expect(isValidRoutingNumber("011000015")).toBe(true);
    expect(isValidRoutingNumber("011000016")).toBe(false);
    expect(isValidRoutingNumber("12345678")).toBe(false);
  });
});

describe("parsePaymentSettings", () => {
  it("trims, strips @ from Venmo, blanks to null", () => {
    const parsed = parsePaymentSettings({ zelleContact: "  pay@example.com ", venmoHandle: "@zach-photo", extraInstructions: "" });
    expect(parsed).toMatchObject({ zelleContact: "pay@example.com", venmoHandle: "zach-photo", extraInstructions: null });
  });
  it("strips spaces from bank numbers", () => {
    expect(parsePaymentSettings({ ...full, routingNumber: "011 000 015", accountNumber: "1234 56789" }))
      .toMatchObject({ routingNumber: "011000015", accountNumber: "123456789" });
  });
  it("requires bank fields all-or-nothing", () => {
    expect(parsePaymentSettings({ bankName: "Example Bank" })).toHaveProperty("error");
  });
  it("requires check fields together", () => {
    expect(parsePaymentSettings({ checkPayableTo: "Zach" })).toHaveProperty("error");
  });
  it("rejects a bad routing number and Venmo handle", () => {
    expect(parsePaymentSettings({ ...full, routingNumber: "011000016" })).toHaveProperty("error");
    expect(parsePaymentSettings({ venmoHandle: "a b" })).toHaveProperty("error");
  });
  it("round-trips through the row shape", () => {
    const parsed = parsePaymentSettings(full);
    expect("error" in parsed).toBe(false);
    expect(rowToSettings(settingsToRow(parsed as typeof full))).toEqual(full);
  });
});

describe("configured methods and default provider", () => {
  it("lists only complete methods", () => {
    expect(configuredMethods(EMPTY_PAYMENT_SETTINGS)).toEqual([]);
    expect(configuredMethods(full)).toEqual(["zelle", "venmo", "check", "bank_transfer"]);
  });
  it("defaults to direct once anything is configured", () => {
    expect(defaultInvoiceProvider(EMPTY_PAYMENT_SETTINGS)).toBe("stripe");
    expect(defaultInvoiceProvider(full)).toBe("direct");
    expect(defaultInvoiceProvider({ ...full, defaultInvoiceProvider: "stripe" })).toBe("stripe");
    // Explicit "direct" with nothing configured can't work — fall back.
    expect(defaultInvoiceProvider({ ...EMPTY_PAYMENT_SETTINGS, defaultInvoiceProvider: "direct" })).toBe("stripe");
  });
  it("paymentSetupOf exposes no numbers", () => {
    expect(paymentSetupOf(full)).toEqual({ configuredMethods: ["zelle", "venmo", "check", "bank_transfer"], defaultProvider: "direct" });
  });
});

describe("email lines never carry bank numbers", () => {
  it("describes each method", () => {
    const lines = directMethodEmailLines(["zelle", "venmo", "check", "bank_transfer"], full, "ZKJ-0001");
    const joined = lines.join("\n");
    expect(joined).toContain("Zelle: pay@example.com");
    expect(joined).toContain("Venmo: @zach-photo");
    expect(joined).toContain("Check: payable to Zach K. Johnson");
    expect(joined).toContain("Bank transfer: account details are on your invoice page");
    expect(joined).not.toContain("011000015");
    expect(joined).not.toContain("123456789");
  });
  it("masks account numbers", () => {
    expect(maskAccount("123456789")).toBe("••••6789");
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx vitest run tests/paymentSettings.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `lib/paymentSettings.ts`**

```ts
// The owner's own payment details for direct invoices (single row in
// payment_settings). Pure — the DB read/write is lib/paymentSettingsStore.ts.
// Bank numbers only ever render on /invoice/[token] and the admin page,
// never in email: directMethodEmailLines is the only email-facing output.
import { METHOD_LABELS, type DirectMethod, type InvoiceProvider } from "@/lib/directInvoices";

export type PaymentSettings = {
  zelleContact: string | null;
  venmoHandle: string | null;
  checkPayableTo: string | null;
  checkMailAddress: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  routingNumber: string | null;
  accountNumber: string | null;
  accountType: "checking" | "savings" | null;
  extraInstructions: string | null;
  defaultInvoiceProvider: InvoiceProvider | null;
};

export const EMPTY_PAYMENT_SETTINGS: PaymentSettings = {
  zelleContact: null,
  venmoHandle: null,
  checkPayableTo: null,
  checkMailAddress: null,
  bankName: null,
  bankAccountName: null,
  routingNumber: null,
  accountNumber: null,
  accountType: null,
  extraInstructions: null,
  defaultInvoiceProvider: null,
};

type Row = Record<string, unknown>;
const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function rowToSettings(row: Row | null | undefined): PaymentSettings {
  if (!row) return { ...EMPTY_PAYMENT_SETTINGS };
  const accountType = row.account_type === "checking" || row.account_type === "savings" ? row.account_type : null;
  const provider = row.default_invoice_provider === "stripe" || row.default_invoice_provider === "direct" ? row.default_invoice_provider : null;
  return {
    zelleContact: s(row.zelle_contact),
    venmoHandle: s(row.venmo_handle),
    checkPayableTo: s(row.check_payable_to),
    checkMailAddress: s(row.check_mail_address),
    bankName: s(row.bank_name),
    bankAccountName: s(row.bank_account_name),
    routingNumber: s(row.routing_number),
    accountNumber: s(row.account_number),
    accountType,
    extraInstructions: s(row.extra_instructions),
    defaultInvoiceProvider: provider,
  };
}

export function settingsToRow(x: PaymentSettings): Row {
  return {
    zelle_contact: x.zelleContact,
    venmo_handle: x.venmoHandle,
    check_payable_to: x.checkPayableTo,
    check_mail_address: x.checkMailAddress,
    bank_name: x.bankName,
    bank_account_name: x.bankAccountName,
    routing_number: x.routingNumber,
    account_number: x.accountNumber,
    account_type: x.accountType,
    extra_instructions: x.extraInstructions,
    default_invoice_provider: x.defaultInvoiceProvider,
  };
}

// ABA routing checksum: 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9) ≡ 0 (mod 10).
export function isValidRoutingNumber(n: string): boolean {
  if (!/^\d{9}$/.test(n)) return false;
  const d = n.split("").map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

export function parsePaymentSettings(body: unknown): PaymentSettings | { error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { error: "Invalid settings." };
  const b = body as Row;
  const text = (key: string, max: number): string | null | { error: string } => {
    const v = b[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return { error: "Invalid settings." };
    const t = v.trim();
    if (t.length > max) return { error: `Keep each field under ${max} characters.` };
    return t || null;
  };
  const fields: [keyof PaymentSettings, number][] = [
    ["zelleContact", 200], ["venmoHandle", 200], ["checkPayableTo", 200], ["checkMailAddress", 300],
    ["bankName", 200], ["bankAccountName", 200], ["routingNumber", 40], ["accountNumber", 40], ["extraInstructions", 500],
  ];
  const out: PaymentSettings = { ...EMPTY_PAYMENT_SETTINGS };
  for (const [key, max] of fields) {
    const v = text(key, max);
    if (v !== null && typeof v === "object") return v;
    (out as Record<string, unknown>)[key] = v;
  }

  if (out.venmoHandle) {
    out.venmoHandle = out.venmoHandle.replace(/^@/, "");
    if (!/^[A-Za-z0-9_-]{5,30}$/.test(out.venmoHandle)) return { error: "Venmo handle should look like @your-name." };
  }
  if (out.routingNumber) out.routingNumber = out.routingNumber.replace(/[\s-]/g, "");
  if (out.accountNumber) out.accountNumber = out.accountNumber.replace(/[\s-]/g, "");

  const bank = [out.bankName, out.bankAccountName, out.routingNumber, out.accountNumber];
  if (bank.some(Boolean) && !bank.every(Boolean)) return { error: "Fill in all bank transfer fields, or leave them all blank." };
  if (out.routingNumber && !isValidRoutingNumber(out.routingNumber)) {
    return { error: "That routing number doesn't look right — check it against a check or your bank's website." };
  }
  if (out.accountNumber && !/^\d{4,17}$/.test(out.accountNumber)) return { error: "Account numbers are 4–17 digits." };
  if (Boolean(out.checkPayableTo) !== Boolean(out.checkMailAddress)) {
    return { error: "For checks, fill in both who to pay and where to mail it." };
  }

  if (b.accountType !== undefined && b.accountType !== null && b.accountType !== "") {
    if (b.accountType !== "checking" && b.accountType !== "savings") return { error: "Invalid account type." };
    out.accountType = b.accountType;
  }
  if (b.defaultInvoiceProvider !== undefined && b.defaultInvoiceProvider !== null && b.defaultInvoiceProvider !== "") {
    if (b.defaultInvoiceProvider !== "stripe" && b.defaultInvoiceProvider !== "direct") return { error: "Invalid default." };
    out.defaultInvoiceProvider = b.defaultInvoiceProvider;
  }
  return out;
}

export function configuredMethods(x: PaymentSettings): DirectMethod[] {
  const out: DirectMethod[] = [];
  if (x.zelleContact) out.push("zelle");
  if (x.venmoHandle) out.push("venmo");
  if (x.checkPayableTo && x.checkMailAddress) out.push("check");
  if (x.bankName && x.bankAccountName && x.routingNumber && x.accountNumber) out.push("bank_transfer");
  return out;
}

export function defaultInvoiceProvider(x: PaymentSettings): InvoiceProvider {
  const anyDirect = configuredMethods(x).length > 0;
  if (x.defaultInvoiceProvider === "stripe") return "stripe";
  return anyDirect ? "direct" : "stripe";
}

export type PaymentSetup = { configuredMethods: DirectMethod[]; defaultProvider: InvoiceProvider };

export function paymentSetupOf(x: PaymentSettings): PaymentSetup {
  return { configuredMethods: configuredMethods(x), defaultProvider: defaultInvoiceProvider(x) };
}

export function maskAccount(n: string): string {
  return `••••${n.slice(-4)}`;
}

// Email-safe "how to pay" lines. Never includes routing/account numbers.
export function directMethodEmailLines(methods: DirectMethod[], x: PaymentSettings, invoiceNumber: string): string[] {
  const lines: string[] = [];
  for (const m of methods) {
    if (m === "zelle" && x.zelleContact) lines.push(`Zelle: ${x.zelleContact}`);
    if (m === "venmo" && x.venmoHandle) lines.push(`Venmo: @${x.venmoHandle}`);
    if (m === "check" && x.checkPayableTo && x.checkMailAddress) {
      lines.push(`Check: payable to ${x.checkPayableTo}, mailed to ${x.checkMailAddress}`);
    }
    if (m === "bank_transfer") lines.push(`${METHOD_LABELS.bank_transfer}: account details are on your invoice page`);
  }
  lines.push(`Please include ${invoiceNumber} in the payment memo.`);
  return lines;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run tests/paymentSettings.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement the store, API route, admin page and nav**

`lib/paymentSettingsStore.ts`:

```ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { rowToSettings, settingsToRow, type PaymentSettings } from "@/lib/paymentSettings";

// Server only (service-role client). Throws on a database error so callers
// never mistake "couldn't read" for "nothing configured".
export async function getPaymentSettings(supabase: SupabaseClient = getSupabaseClient()): Promise<PaymentSettings> {
  const { data, error } = await supabase.from("payment_settings").select("*").eq("id", 1).maybeSingle();
  if (error) throw error;
  return rowToSettings(data);
}

export async function savePaymentSettings(settings: PaymentSettings, supabase: SupabaseClient = getSupabaseClient()): Promise<void> {
  const { error } = await supabase
    .from("payment_settings")
    .upsert({ id: 1, ...settingsToRow(settings), updated_at: new Date().toISOString() });
  if (error) throw error;
}
```

`app/api/admin/payment-settings/route.ts`:

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { parsePaymentSettings } from "@/lib/paymentSettings";
import { savePaymentSettings } from "@/lib/paymentSettingsStore";

export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const parsed = parsePaymentSettings(await request.json().catch(() => null));
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  try {
    await savePaymentSettings(parsed);
  } catch (err) {
    console.error("payment settings save failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
```

`app/admin/payment-details/page.tsx`:

```tsx
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/adminAccess";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import type { PaymentSettings } from "@/lib/paymentSettings";
import PaymentDetailsForm from "./PaymentDetailsForm";

export function generateMetadata(): Metadata {
  return { title: "Admin — Payment details" };
}

export default async function PaymentDetailsPage() {
  if (!(await requireAdmin())) return null;
  let settings: PaymentSettings | null = null;
  try {
    settings = await getPaymentSettings();
  } catch (err) {
    console.error("payment settings load failed:", err);
  }
  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-4xl italic text-foreground">Payment details</h1>
        <p className="mt-4 text-sm text-muted">
          How clients pay a Direct invoice. Bank numbers only appear on the client&apos;s private invoice page — never in email.
        </p>
      </div>
      {settings ? <PaymentDetailsForm initial={settings} /> : <p className="text-red-700">Couldn&apos;t load payment details. Refresh to try again.</p>}
    </div>
  );
}
```

`app/admin/payment-details/PaymentDetailsForm.tsx`: a `"use client"` form. Use the same input classes as `InvoiceForm.tsx` (`mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent`, labels `block text-xs uppercase tracking-[0.15em] text-muted`).

```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { maskAccount, type PaymentSettings } from "@/lib/paymentSettings";

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const H2 = "mb-4 text-xs uppercase tracking-[0.3em] text-muted";

type Form = Record<keyof PaymentSettings, string>;

function toForm(s: PaymentSettings): Form {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ""])) as Form;
}

export default function PaymentDetailsForm({ initial }: { initial: PaymentSettings }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(toForm(initial));
  const [revealAccount, setRevealAccount] = useState(!initial.accountNumber);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const set = (key: keyof PaymentSettings) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setStatus("idle");
  };

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("saving");
    setError("");
    try {
      const res = await fetch("/api/admin/payment-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setStatus("error");
        return;
      }
      setStatus("saved");
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
      setStatus("error");
    }
  }

  const field = (key: keyof PaymentSettings, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={key} className={LABEL}>{label}</label>
      <input id={key} type="text" value={form[key]} onChange={set(key)} className={FIELD} {...props} />
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-10">
      <section className="space-y-4">
        <h2 className={H2}>Zelle</h2>
        {field("zelleContact", "Zelle email or phone")}
        <p className="text-xs text-muted">Free, and usually instant for clients with a US bank — the best choice for large invoices.</p>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Venmo</h2>
        {field("venmoHandle", "Venmo handle", { placeholder: "@your-name" })}
        <p className="text-xs text-muted">
          Venmo&apos;s terms don&apos;t allow business payments to a personal profile, and business profiles charge a fee to receive money.
          Prefer Zelle or bank transfer for big invoices.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Check</h2>
        {field("checkPayableTo", "Make checks payable to")}
        <div>
          <label htmlFor="checkMailAddress" className={LABEL}>Mail checks to</label>
          <textarea id="checkMailAddress" rows={2} value={form.checkMailAddress} onChange={set("checkMailAddress")} className={FIELD} />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Bank transfer (ACH / wire)</h2>
        {field("bankName", "Bank name")}
        {field("bankAccountName", "Name on the account")}
        {field("routingNumber", "Routing number", { inputMode: "numeric", autoComplete: "off" })}
        <div>
          <label htmlFor="accountNumber" className={LABEL}>Account number</label>
          {revealAccount ? (
            <input id="accountNumber" type="text" inputMode="numeric" autoComplete="off" value={form.accountNumber} onChange={set("accountNumber")} className={FIELD} />
          ) : (
            <p className="mt-2 flex items-center gap-4 py-2 text-foreground">
              {maskAccount(form.accountNumber)}
              <button type="button" onClick={() => setRevealAccount(true)} className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline">
                Show / change
              </button>
            </p>
          )}
        </div>
        <div>
          <label htmlFor="accountType" className={LABEL}>Account type</label>
          <select id="accountType" value={form.accountType} onChange={set("accountType")} className={FIELD}>
            <option value="">—</option>
            <option value="checking">Checking</option>
            <option value="savings">Savings</option>
          </select>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Other</h2>
        <div>
          <label htmlFor="extraInstructions" className={LABEL}>Extra instructions on the invoice page (optional)</label>
          <textarea id="extraInstructions" rows={3} maxLength={500} value={form.extraInstructions} onChange={set("extraInstructions")} className={FIELD} />
        </div>
        <div>
          <label htmlFor="defaultInvoiceProvider" className={LABEL}>New invoices default to</label>
          <select id="defaultInvoiceProvider" value={form.defaultInvoiceProvider} onChange={set("defaultInvoiceProvider")} className={FIELD}>
            <option value="">Automatic (Direct once a method is set up)</option>
            <option value="direct">Direct (no fees)</option>
            <option value="stripe">Stripe (card)</option>
          </select>
        </div>
      </section>

      {error && <p className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={status === "saving"}
        className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
      >
        {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save"}
      </button>
    </form>
  );
}
```

In `app/admin/AdminNav.tsx`, in the group whose `href` is `/admin/contracts`, add `{ href: "/admin/payment-details", label: "Payment details" }` after the `Invoices` link.

- [ ] **Step 6: Verify**

Run: `npm test && npm run lint && npx tsc --noEmit`
Expected: all pass. `tests/adminPageAuth.test.ts` now includes `app/admin/payment-details/page.tsx` and passes.

- [ ] **Step 7: Commit**

```bash
git add lib/paymentSettings.ts lib/paymentSettingsStore.ts app/api/admin/payment-settings app/admin/payment-details app/admin/AdminNav.tsx tests/paymentSettings.test.ts
git commit -m "Add Payment details settings for direct invoices

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Extract booking-on-payment into `lib/invoiceBookings.ts`

A pure refactor of `lib/invoicesWebhook.ts`. Stripe behavior must not change.

**Files:**
- Create: `lib/invoiceBookings.ts`
- Modify: `lib/invoicesWebhook.ts`

**Interfaces:**
- Consumes: `PendingBooking` from `lib/directInvoices.ts` (Task 2). Delete the local `PendingBooking` type in the webhook and import this one; the shapes are identical.
- Produces:
  - `type InvoiceBookingTarget = { id: string; booking_id: string | null; client_name: string; client_email: string; hosted_invoice_url: string | null }`
  - `bookInvoiceLines(supabase, invoice: InvoiceBookingTarget, pending: PendingBooking[], receipt: { amountPaidCents: number; invoiceNumber: string | null; location: string }): Promise<void>`
  - `recordBookingsPaid(supabase, invoiceId, linkedBookingId, amountCents, method: string): Promise<boolean>` (the old `recordInvoicePayment` with a `method` parameter)
  - `clearBookingsPaid(supabase, invoiceId, linkedBookingId): Promise<void>`

- [ ] **Step 1: Move the code**

Create `lib/invoiceBookings.ts` and move these into it **verbatim** (keep every comment), changing only what's listed:
1. `BookingRow` type and `createDeferredBooking`. Rename its `invoiceRow: InvoiceRow` parameter type to `InvoiceBookingTarget`, and export `InvoiceBookingTarget` with the shape above.
2. Everything in `handleInvoicePaid` from `const booked: …` down to and including the `booking_id` link block. It becomes the body of:

```ts
export async function bookInvoiceLines(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoice: InvoiceBookingTarget,
  pending: PendingBooking[],
  receipt: { amountPaidCents: number; invoiceNumber: string | null; location: string },
): Promise<void> {
  // (moved code; replace `data` with `invoice`, `invoice.amount_paid` with
  // `receipt.amountPaidCents`, `invoice.number ?? null` with
  // `receipt.invoiceNumber`, and `location` with `receipt.location`)
}
```

3. `recordInvoicePayment` → exported `recordBookingsPaid`, with a new final parameter `method: string` used in place of the literal `"stripe"` in the update.
4. Add:

```ts
// Undo for a direct invoice that drops back below paid in full: clears the
// amount recordBookingsPaid put on the bookings this invoice billed (or its
// legacy linked booking). Stripe-paid bookings are never touched.
export async function clearBookingsPaid(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoiceId: string,
  linkedBookingId: string | null,
): Promise<void> {
  const { data: billed, error } = await supabase.from("bookings").select("id").eq("invoice_id", invoiceId);
  if (error) {
    console.error(`Billed-bookings lookup failed for invoice ${invoiceId}:`, error);
    return;
  }
  const ids = (billed ?? []).map((b) => b.id as string);
  if (ids.length === 0 && linkedBookingId) ids.push(linkedBookingId);
  if (ids.length === 0) return;
  const { error: clearError } = await supabase
    .from("bookings")
    .update({ amount_paid_cents: null, payment_method: null })
    .in("id", ids)
    .neq("payment_method", "stripe");
  if (clearError) console.error(`Failed to clear payment on invoice ${invoiceId}'s bookings:`, clearError);
}
```

Imports needed in the new file: `getSupabaseClient` (for the type), `businessLocalToUtcIso`, `addMinutesToTime`, `pushBookingToGoogleCalendar`, `broadcastBookingChange`, `sendInvoiceBookingsConfirmedEmail`, `sendInvoiceBookingConflictEmail`, `allocateInvoicePayment`, and `type PendingBooking` from `@/lib/directInvoices`.

- [ ] **Step 2: Rewire the webhook**

In `handleInvoicePaid`, replace the moved blocks with:

```ts
  const paymentRecorded = await recordBookingsPaid(supabase, data.id, data.booking_id, invoice.amount_paid, "stripe");
  // ... (pending-building code stays exactly as it is) ...
  if (pending.length === 0) {
    return { retry: !paymentRecorded };
  }
  await bookInvoiceLines(supabase, data, pending, {
    amountPaidCents: invoice.amount_paid,
    invoiceNumber: invoice.number ?? null,
    location,
  });
  return { retry: !paymentRecorded };
```

Remove now-unused imports from the webhook file.

- [ ] **Step 3: Verify there's no behavior change**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass.
Then read `git diff lib/invoicesWebhook.ts lib/invoiceBookings.ts`. Apart from the renames listed above, every moved line must be identical. Note "pure move" in the commit body.

- [ ] **Step 4: Commit**

```bash
git add lib/invoiceBookings.ts lib/invoicesWebhook.ts
git commit -m "Extract invoice booking-on-payment into lib/invoiceBookings.ts

Pure move so direct invoices can share it; Stripe webhook behavior unchanged.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Create and send direct invoices

**Files:**
- Create: `lib/invoicePayload.ts`, `lib/directInvoiceStore.ts`
- Modify: `app/api/admin/invoices/route.ts`, `lib/email.ts`

**Interfaces:**
- Consumes: Task 2 (`parseDirectOptions`, `addDaysToDate`, `DEFAULT_DUE_DAYS`, `invoicePageUrl`, `sumCents`, `summarizeDirectInvoice`, types), Task 3 (`getPaymentSettings`, `configuredMethods`, `directMethodEmailLines`), `sendInvoiceSentNotification`.
- Produces:
  - `lib/invoicePayload.ts`: `type LineItemPayload` (= `SourceLine`), `type CreatePayload` (existing fields + `provider: InvoiceProvider` + `direct: unknown`), `parseCreatePayload(body): CreatePayload | null`, `prepareLineItems(supabase, payload): Promise<{ ok: true; lineItems: { description: string; amountCents: number }[]; lineBookings: LineBookingInput[] } | { ok: false; status: number; error: string }>`
  - `lib/directInvoiceStore.ts`: `type InvoicePaymentRow`, `type DirectInvoiceRow`, `DIRECT_INVOICE_SELECT`, `newPublicToken()`, `businessToday()`, `directSummary(inv, today)`, `loadDirectInvoice(supabase, id)`, `loadDirectInvoiceByToken(supabase, token)`, `type DirectInvoiceInput`, `createDirectInvoice(supabase, input)`, `sendDirectInvoiceEmails(inv, settings, opts)`
  - `lib/email.ts`: `sendDirectInvoiceEmail(params)`

- [ ] **Step 1: Extract the payload parsing**

Move `LineItemPayload`, `parseLineItem`, `BillingAddressPayload`, `parseBillingAddress`, `CreatePayload` and `parseCreatePayload` from `app/api/admin/invoices/route.ts` into `lib/invoicePayload.ts` unchanged, and export `parseCreatePayload` and the types. Then make two additions:
- `LineItemPayload`: annotate it as `type LineItemPayload = SourceLine` (import `SourceLine` from `@/lib/directInvoices`). The shapes already match. The old `booking: LineBooking | null` is structurally `LineBookingInput`.
- In `CreatePayload`, add `provider: InvoiceProvider; direct: unknown;`. In the return of `parseCreatePayload`, add `provider: b.provider === "direct" ? "direct" : "stripe", direct: b.direct ?? null,`.

Then move the route's line-booking validation and label folding (from `const lineBookings = …` through the `lineItems` map) into:

```ts
export async function prepareLineItems(
  supabase: SupabaseClient,
  payload: CreatePayload,
): Promise<
  | { ok: true; lineItems: { description: string; amountCents: number }[]; lineBookings: LineBookingInput[] }
  | { ok: false; status: number; error: string }
> {
  // moved code; each `return Response.json({ error }, { status })` becomes
  // `return { ok: false, status, error }`
  return { ok: true, lineItems, lineBookings };
}
```

The route's Stripe path calls `parseCreatePayload` + `prepareLineItems`, then continues exactly as before.

- [ ] **Step 2: Add `sendDirectInvoiceEmail` to `lib/email.ts`**

Put it right after `sendInvoiceSentNotification`:

```ts
// Direct (no-Stripe) invoice email. Lists only email-safe payment details
// (lib/paymentSettings.ts's directMethodEmailLines) — bank routing/account
// numbers live on the invoice page only.
export async function sendDirectInvoiceEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceUrl: string;
  details: InvoiceEmailDetails;
  methodLines: string[];
  depositCents: number | null;
  paidCents: number;
  balanceCents: number;
  updated: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { invoiceNumber, items, totalCents, dueDate, location } = params.details;
  const balance = formatCents(params.balanceCents);
  const details: { label: string; value: string }[] = [];
  if (invoiceNumber) details.push({ label: "Invoice", value: invoiceNumber });
  if (dueDate) details.push({ label: "Due", value: formatBusinessDate(dueDate) });
  if (location) details.push({ label: "Location", value: location });
  if (params.paidCents > 0) details.push({ label: "Paid so far", value: formatCents(params.paidCents) });
  const depositOpen = params.depositCents !== null && params.paidCents < params.depositCents;
  if (depositOpen) details.push({ label: "Deposit to reserve", value: formatCents(params.depositCents! - params.paidCents) });

  return sendClientEmail({
    to: params.clientEmail,
    subject: `${params.updated ? "Updated invoice" : "Invoice"} from ${BUSINESS.name}${invoiceNumber ? ` (${invoiceNumber})` : ""} — ${formatCents(totalCents)}`,
    content: {
      preheader: `${balance} due${dueDate ? ` by ${formatBusinessDate(dueDate)}` : ""}.`,
      eyebrow: "Invoice",
      heading: params.updated ? "Your invoice was updated" : "Your invoice is ready",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Thank you for choosing ${BUSINESS.name} Photography. Your invoice is summarized below, with the ways you can pay.`,
        ...(location
          ? [depositOpen
              ? "Your session dates will be confirmed as soon as your deposit arrives."
              : "Your session dates will be confirmed as soon as payment arrives."]
          : []),
      ],
      items: items.map((item) => ({ description: item.description, amount: formatCents(item.amountCents) })),
      total: { label: "Balance due", amount: balance },
      details,
      button: { label: "View invoice & payment options", url: params.invoiceUrl },
      outro: [
        "How to pay:",
        ...params.methodLines,
        "We will never email you new bank details. If you get a message saying our account changed, call us before sending money.",
        "Once your payment arrives you'll get a receipt. Questions? Just reply to this email.",
      ],
    },
  });
}
```

- [ ] **Step 3: Implement `lib/directInvoiceStore.ts` (create/load/send)**

```ts
// Server-side storage and sending for direct (no-Stripe) invoices. Pure
// decisions live in lib/directInvoices.ts.
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  invoicePageUrl,
  sumCents,
  summarizeDirectInvoice,
  type DirectMethod,
  type DirectSummary,
  type LineBookingInput,
  type RecordMethod,
  type SourceLine,
} from "@/lib/directInvoices";
import { directMethodEmailLines, type PaymentSettings } from "@/lib/paymentSettings";
import { sendDirectInvoiceEmail, sendInvoiceSentNotification } from "@/lib/email";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

export type InvoicePaymentRow = {
  id: string;
  invoice_id: string;
  amount_cents: number;
  method: RecordMethod;
  received_on: string;
  note: string | null;
  created_at: string;
};

export type DirectInvoiceRow = {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  booking_id: string | null;
  status: "open" | "paid" | "void";
  due_date: string | null;
  hosted_invoice_url: string | null;
  invoice_number: string;
  public_token: string;
  payment_methods: DirectMethod[];
  line_bookings: LineBookingInput[];
  source_lines: SourceLine[];
  booking_notes: string | null;
  location: string | null;
  deposit_cents: number | null;
  auto_reminders: boolean;
  paid_at: string | null;
  line_bookings_booked_at: string | null;
  booking_conflict: boolean;
  created_at: string;
  invoice_line_items: { id: string; description: string; amount_cents: number; sort_order: number }[];
  invoice_payments: InvoicePaymentRow[];
};

export const DIRECT_INVOICE_SELECT = "*, invoice_line_items(*), invoice_payments(*)";

export function newPublicToken(): string {
  return randomBytes(32).toString("base64url");
}

export function businessToday(): string {
  return utcIsoToBusinessDate(new Date().toISOString());
}

function sortRow(inv: DirectInvoiceRow): DirectInvoiceRow {
  return {
    ...inv,
    invoice_line_items: [...(inv.invoice_line_items ?? [])].sort((a, b) => a.sort_order - b.sort_order),
    invoice_payments: [...(inv.invoice_payments ?? [])].sort((a, b) => a.received_on.localeCompare(b.received_on)),
  };
}

export function directSummary(inv: DirectInvoiceRow, today: string): DirectSummary & { totalCents: number } {
  const totalCents = sumCents(inv.invoice_line_items);
  return {
    totalCents,
    ...summarizeDirectInvoice({ status: inv.status, totalCents, paidCents: sumCents(inv.invoice_payments), dueDate: inv.due_date, today }),
  };
}

export async function loadDirectInvoice(supabase: SupabaseClient, id: string): Promise<DirectInvoiceRow | null> {
  const { data, error } = await supabase
    .from("invoices")
    .select(DIRECT_INVOICE_SELECT)
    .eq("id", id)
    .eq("payment_provider", "direct")
    .maybeSingle();
  if (error) throw error;
  return data ? sortRow(data as DirectInvoiceRow) : null;
}

export async function loadDirectInvoiceByToken(supabase: SupabaseClient, token: string): Promise<DirectInvoiceRow | null> {
  const { data, error } = await supabase
    .from("invoices")
    .select(DIRECT_INVOICE_SELECT)
    .eq("public_token", token)
    .eq("payment_provider", "direct")
    .maybeSingle();
  if (error) throw error;
  return data ? sortRow(data as DirectInvoiceRow) : null;
}

export type DirectInvoiceInput = {
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  bookingId: string | null;
  lineItems: { description: string; amountCents: number }[];
  sourceLines: SourceLine[];
  lineBookings: LineBookingInput[];
  bookingNotes: string | null;
  location: string | null;
  dueDate: string;
  methods: DirectMethod[];
  depositCents: number | null;
  autoReminders: boolean;
  // Bookings this invoice bills (sets bookings.invoice_id), as the Stripe
  // path does in lib/adminBookingInvoice.ts.
  billedBookingIds?: string[];
};

export async function createDirectInvoice(
  supabase: SupabaseClient,
  input: DirectInvoiceInput,
): Promise<{ ok: true; invoice: DirectInvoiceRow } | { ok: false; error: string }> {
  const { data: number, error: numberError } = await supabase.rpc("next_direct_invoice_number");
  if (numberError || typeof number !== "string") {
    console.error("next_direct_invoice_number failed:", numberError);
    return { ok: false, error: "Couldn't number the invoice." };
  }
  const token = newPublicToken();
  const { data: inserted, error: insertError } = await supabase
    .from("invoices")
    .insert({
      payment_provider: "direct",
      client_name: input.clientName,
      client_email: input.clientEmail,
      client_phone: input.clientPhone,
      booking_id: input.bookingId,
      status: "open",
      due_date: input.dueDate,
      invoice_number: number,
      public_token: token,
      hosted_invoice_url: invoicePageUrl(token),
      payment_methods: input.methods,
      line_bookings: input.lineBookings,
      source_lines: input.sourceLines,
      booking_notes: input.bookingNotes,
      location: input.lineBookings.length > 0 ? input.location : null,
      deposit_cents: input.depositCents,
      auto_reminders: input.autoReminders,
    })
    .select("id")
    .single();
  if (insertError || !inserted) {
    console.error("direct invoice insert failed:", insertError);
    return { ok: false, error: "Couldn't save the invoice." };
  }

  const { error: itemsError } = await supabase.from("invoice_line_items").insert(
    input.lineItems.map((item, index) => ({
      invoice_id: inserted.id,
      description: item.description.trim(),
      amount_cents: item.amountCents,
      sort_order: index,
    })),
  );
  if (itemsError) {
    // Everything is local, so roll back rather than leave a $0 invoice.
    console.error("direct invoice line items insert failed:", itemsError);
    await supabase.from("invoices").delete().eq("id", inserted.id);
    return { ok: false, error: "Couldn't save the invoice." };
  }

  if (input.billedBookingIds?.length) {
    const { error: linkError } = await supabase
      .from("bookings")
      .update({ invoice_id: inserted.id })
      .in("id", input.billedBookingIds);
    if (linkError) console.error(`bookings.invoice_id link failed for invoice ${inserted.id}:`, linkError);
  }

  const invoice = await loadDirectInvoice(supabase, inserted.id);
  if (!invoice) return { ok: false, error: "Couldn't load the saved invoice." };
  return { ok: true, invoice };
}

// Client email + owner copy. Never throws; reports whether the client copy went out.
export async function sendDirectInvoiceEmails(
  inv: DirectInvoiceRow,
  settings: PaymentSettings,
  opts: { updated: boolean },
): Promise<{ clientOk: boolean }> {
  const summary = directSummary(inv, businessToday());
  const url = inv.hosted_invoice_url!;
  const result = await sendDirectInvoiceEmail({
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    invoiceUrl: url,
    details: {
      invoiceNumber: inv.invoice_number,
      items: inv.invoice_line_items.map((i) => ({ description: i.description, amountCents: i.amount_cents })),
      totalCents: summary.totalCents,
      dueDate: inv.due_date ? `${inv.due_date}T12:00:00Z` : null,
      location: inv.line_bookings.length > 0 ? inv.location : null,
    },
    methodLines: directMethodEmailLines(inv.payment_methods, settings, inv.invoice_number),
    depositCents: inv.deposit_cents,
    paidCents: summary.paidCents,
    balanceCents: summary.balanceCents,
    updated: opts.updated,
  });
  if (!result.ok) console.error("Direct invoice email failed:", result.error);
  const notify = await sendInvoiceSentNotification({
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    hostedInvoiceUrl: url,
    clientEmailFailed: !result.ok,
  });
  if (!notify.ok) console.error("Invoice-sent admin notification failed:", notify.error);
  return { clientOk: result.ok };
}
```

Note: `dueDate` in `InvoiceEmailDetails` is an ISO instant and `formatBusinessDate` formats in Chicago time. Noon UTC on the due date lands on the same calendar day in Chicago, so the date shows correctly.

- [ ] **Step 4: Add the direct branch to `POST /api/admin/invoices`**

Right after `prepareLineItems` succeeds, and before any Stripe call:

```ts
  if (payload.provider === "direct") {
    let settings: PaymentSettings;
    try {
      settings = await getPaymentSettings(supabase);
    } catch (err) {
      console.error("payment settings load failed:", err);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    const totalCents = prepared.lineItems.reduce((sum, i) => sum + i.amountCents, 0);
    const options = parseDirectOptions(payload.direct, totalCents, configuredMethods(settings));
    if ("error" in options) return Response.json({ error: options.error }, { status: 400 });
    const created = await createDirectInvoice(supabase, {
      clientName: payload.clientName,
      clientEmail: payload.clientEmail,
      clientPhone: payload.clientPhone,
      bookingId: payload.bookingId,
      lineItems: prepared.lineItems,
      sourceLines: payload.lineItems,
      lineBookings: prepared.lineBookings,
      bookingNotes: payload.bookingNotes,
      location: prepared.lineBookings.length > 0 ? (payload.location ?? STUDIO_ADDRESS) : null,
      dueDate: payload.dueDate ?? addDaysToDate(businessToday(), DEFAULT_DUE_DAYS),
      ...options,
    });
    if (!created.ok) return Response.json({ error: created.error }, { status: 500 });
    const sent = await sendDirectInvoiceEmails(created.invoice, settings, { updated: false });
    return Response.json({ invoice: created.invoice, emailFailed: !sent.clientOk }, { status: 201 });
  }
```

(`prepared` is the `ok: true` result of `prepareLineItems`. Rename the route's existing local variables to match.)

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add lib/invoicePayload.ts lib/directInvoiceStore.ts lib/email.ts app/api/admin/invoices/route.ts
git commit -m "Create and email direct (no-Stripe) invoices

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Record and undo payments (+ receipts, booking on payment)

**Files:**
- Modify: `lib/directInvoiceStore.ts`, `lib/email.ts`
- Create: `app/api/admin/invoices/[id]/payments/route.ts`, `app/api/admin/invoices/[id]/payments/[paymentId]/route.ts`

**Interfaces:**
- Consumes: `parseRecordPayment`, `shouldBookLines`, `pendingFromDirectInvoice`, `METHOD_LABELS` (Task 2); `bookInvoiceLines`, `recordBookingsPaid`, `clearBookingsPaid` (Task 4); `loadDirectInvoice`, `directSummary`, `businessToday` (Task 5).
- Produces:
  - `type StoreResult<T> = ({ ok: true } & T) | { ok: false; status: number; error: string }`
  - `recordDirectPayment(supabase, invoiceId, body): Promise<StoreResult<{ summary: DirectSummary; receiptFailed: boolean }>>`
  - `undoDirectPayment(supabase, invoiceId, paymentId): Promise<StoreResult<{ summary: DirectSummary }>>`
  - `lib/email.ts`: `sendInvoicePaymentReceiptEmail(params)`

- [ ] **Step 1: Add the receipt email to `lib/email.ts`**

```ts
// Sent when the owner records a direct-invoice payment (and leaves "Email
// receipt" checked).
export async function sendInvoicePaymentReceiptEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceNumber: string;
  amountCents: number;
  methodLabel: string;
  receivedOn: string; // YYYY-MM-DD
  balanceCents: number;
  invoiceUrl: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const paidInFull = params.balanceCents === 0;
  const amount = formatCents(params.amountCents);
  return sendClientEmail({
    to: params.clientEmail,
    subject: paidInFull
      ? `Paid in full — thank you (${params.invoiceNumber})`
      : `Payment received — ${amount} (${params.invoiceNumber})`,
    content: {
      preheader: paidInFull ? "Your invoice is paid in full." : `${formatCents(params.balanceCents)} remaining.`,
      eyebrow: "Receipt",
      heading: paidInFull ? "Paid in full — thank you!" : "Payment received",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [`Thank you — your ${params.methodLabel} payment of ${amount} has been received.`],
      details: [
        { label: "Invoice", value: params.invoiceNumber },
        { label: "Received", value: formatDateOnly(params.receivedOn) },
        { label: "Amount", value: amount },
        { label: "Remaining balance", value: formatCents(params.balanceCents) },
      ],
      button: { label: "View invoice", url: params.invoiceUrl },
      outro: ["Questions? Just reply to this email."],
    },
  });
}
```

Add `formatDateOnly` to the `@/lib/format` import at the top of `lib/email.ts`.

- [ ] **Step 2: Implement record/undo in `lib/directInvoiceStore.ts`**

```ts
export type StoreResult<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

export async function recordDirectPayment(
  supabase: SupabaseClient,
  invoiceId: string,
  body: unknown,
): Promise<StoreResult<{ summary: DirectSummary; receiptFailed: boolean }>> {
  const inv = await loadDirectInvoice(supabase, invoiceId);
  if (!inv) return { ok: false, status: 404, error: "Invoice not found." };
  if (inv.status === "void") return { ok: false, status: 409, error: "This invoice is void." };
  const today = businessToday();
  const before = directSummary(inv, today);
  if (before.status === "paid") return { ok: false, status: 409, error: "This invoice is already paid in full." };
  const input = parseRecordPayment(body, before.balanceCents, today);
  if ("error" in input) return { ok: false, status: 400, error: input.error };

  const { error: insertError } = await supabase.from("invoice_payments").insert({
    invoice_id: inv.id,
    amount_cents: input.amountCents,
    method: input.method,
    received_on: input.receivedOn,
    note: input.note,
  });
  if (insertError) {
    console.error("invoice payment insert failed:", insertError);
    return { ok: false, status: 500, error: "Couldn't save the payment." };
  }

  const paidCents = before.paidCents + input.amountCents;
  const paidInFull = paidCents >= before.totalCents;
  if (paidInFull) {
    const { error: paidError } = await supabase
      .from("invoices")
      .update({ status: "paid", paid_at: new Date().toISOString() })
      .eq("id", inv.id)
      .eq("status", "open");
    if (paidError) console.error(`Failed to mark invoice ${inv.id} paid:`, paidError);
    await recordBookingsPaid(supabase, inv.id, inv.booking_id, paidCents, input.method);
    // A payment the client reported is now settled.
    await supabase.from("invoice_payment_reports").update({ resolved_at: new Date().toISOString() })
      .eq("invoice_id", inv.id).is("resolved_at", null);
  }

  if (
    shouldBookLines({
      paidCents,
      depositCents: inv.deposit_cents,
      lineBookingsBookedAt: inv.line_bookings_booked_at,
      lineBookingCount: inv.line_bookings.length,
    })
  ) {
    // Claim first so two quick payments can never book the sessions twice.
    const { data: claimed } = await supabase
      .from("invoices")
      .update({ line_bookings_booked_at: new Date().toISOString() })
      .eq("id", inv.id)
      .is("line_bookings_booked_at", null)
      .select("id")
      .maybeSingle();
    if (claimed) {
      const location = inv.location ?? STUDIO_ADDRESS;
      await bookInvoiceLines(supabase, inv, pendingFromDirectInvoice(inv, location), {
        amountPaidCents: paidCents,
        invoiceNumber: inv.invoice_number,
        location,
      });
    }
  }

  let receiptFailed = false;
  if (input.sendReceipt) {
    const receipt = await sendInvoicePaymentReceiptEmail({
      clientName: inv.client_name,
      clientEmail: inv.client_email,
      invoiceNumber: inv.invoice_number,
      amountCents: input.amountCents,
      methodLabel: METHOD_LABELS[input.method],
      receivedOn: input.receivedOn,
      balanceCents: Math.max(0, before.totalCents - paidCents),
      invoiceUrl: inv.hosted_invoice_url!,
    });
    if (!receipt.ok) {
      console.error("Payment receipt email failed:", receipt.error);
      receiptFailed = true;
    }
  }

  const summary = summarizeDirectInvoice({
    status: paidInFull ? "paid" : inv.status,
    totalCents: before.totalCents,
    paidCents,
    dueDate: inv.due_date,
    today,
  });
  return { ok: true, summary, receiptFailed };
}

export async function undoDirectPayment(
  supabase: SupabaseClient,
  invoiceId: string,
  paymentId: string,
): Promise<StoreResult<{ summary: DirectSummary }>> {
  const inv = await loadDirectInvoice(supabase, invoiceId);
  if (!inv) return { ok: false, status: 404, error: "Invoice not found." };
  const payment = inv.invoice_payments.find((p) => p.id === paymentId);
  if (!payment) return { ok: false, status: 404, error: "Payment not found." };
  const { error } = await supabase.from("invoice_payments").delete().eq("id", paymentId).eq("invoice_id", inv.id);
  if (error) {
    console.error("invoice payment delete failed:", error);
    return { ok: false, status: 500, error: "Couldn't undo the payment." };
  }
  const totalCents = sumCents(inv.invoice_line_items);
  const paidCents = sumCents(inv.invoice_payments) - payment.amount_cents;
  let status = inv.status;
  if (inv.status === "paid" && paidCents < totalCents) {
    const { error: reopenError } = await supabase
      .from("invoices")
      .update({ status: "open", paid_at: null })
      .eq("id", inv.id);
    if (reopenError) console.error(`Failed to reopen invoice ${inv.id}:`, reopenError);
    await clearBookingsPaid(supabase, inv.id, inv.booking_id);
    status = "open";
  }
  // Sessions already booked stay booked (line_bookings_booked_at stays set).
  return { ok: true, summary: summarizeDirectInvoice({ status, totalCents, paidCents, dueDate: inv.due_date, today: businessToday() }) };
}
```

Add these imports to the store: `parseRecordPayment`, `shouldBookLines`, `pendingFromDirectInvoice`, `METHOD_LABELS` from `@/lib/directInvoices`; `bookInvoiceLines`, `recordBookingsPaid`, `clearBookingsPaid` from `@/lib/invoiceBookings`; `sendInvoicePaymentReceiptEmail` from `@/lib/email`; `STUDIO_ADDRESS` from `@/lib/seo`.

- [ ] **Step 3: Add the routes**

`app/api/admin/invoices/[id]/payments/route.ts`:

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { recordDirectPayment } from "@/lib/directInvoiceStore";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  try {
    const result = await recordDirectPayment(getSupabaseClient(), id, await request.json().catch(() => null));
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ summary: result.summary, receiptFailed: result.receiptFailed });
  } catch (err) {
    console.error("record payment failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
```

`app/api/admin/invoices/[id]/payments/[paymentId]/route.ts`:

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { undoDirectPayment } from "@/lib/directInvoiceStore";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; paymentId: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id, paymentId } = await params;
  if (!isUuid(id) || !isUuid(paymentId)) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const result = await undoDirectPayment(getSupabaseClient(), id, paymentId);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ summary: result.summary });
  } catch (err) {
    console.error("undo payment failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
```

- [ ] **Step 4: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass. The booking-threshold and parse rules are already covered by Task 2's tests.

- [ ] **Step 5: Commit**

```bash
git add lib/directInvoiceStore.ts lib/email.ts "app/api/admin/invoices/[id]/payments"
git commit -m "Record and undo direct-invoice payments with receipts and booking on payment

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Void, resend, edit, and cancel-booking handling for direct invoices

**Files:**
- Modify: `lib/directInvoiceStore.ts`, `app/api/admin/invoices/[id]/void/route.ts`, `app/api/admin/invoices/[id]/resend/route.ts`, `lib/adminBookingInvoice.ts`, `lib/adminBooking.ts`
- Create: `app/api/admin/invoices/[id]/route.ts`

**Interfaces:**
- Consumes: `canVoidDirect`, `directEditMode`, `parseLimitedEdit`, `parseDirectOptions` (Task 2); `parseCreatePayload`, `prepareLineItems` (Task 5); `getPaymentSettings`, `configuredMethods` (Task 3).
- Produces:
  - `voidDirectInvoice(supabase, id): Promise<StoreResult<{}>>`
  - `editDirectInvoice(supabase, id, body, settings): Promise<StoreResult<{ invoice: DirectInvoiceRow; mode: DirectEditMode }>>`
  - `lib/adminBooking.ts`: `DIRECT_INVOICE_HAS_PAYMENTS` message constant

- [ ] **Step 1: Void + edit in the store**

```ts
export async function voidDirectInvoice(supabase: SupabaseClient, id: string): Promise<StoreResult<object>> {
  const inv = await loadDirectInvoice(supabase, id);
  if (!inv) return { ok: false, status: 404, error: "Invoice not found." };
  const check = canVoidDirect({ status: inv.status, paymentCount: inv.invoice_payments.length });
  if (!check.ok) return { ok: false, status: 409, error: check.error };
  const { error } = await supabase.from("invoices").update({ status: "void" }).eq("id", id).eq("status", "open");
  if (error) {
    console.error("direct invoice void failed:", error);
    return { ok: false, status: 500, error: "Couldn't void the invoice." };
  }
  await supabase.from("invoice_payment_reports").update({ resolved_at: new Date().toISOString() })
    .eq("invoice_id", id).is("resolved_at", null);
  return { ok: true };
}

// body.full === true → full edit (same shape as create, plus `sendUpdate`);
// otherwise a limited edit of dueDate / methods / autoReminders.
export async function editDirectInvoice(
  supabase: SupabaseClient,
  id: string,
  body: unknown,
  settings: PaymentSettings,
): Promise<StoreResult<{ invoice: DirectInvoiceRow; mode: DirectEditMode }>> {
  const inv = await loadDirectInvoice(supabase, id);
  if (!inv) return { ok: false, status: 404, error: "Invoice not found." };
  if (inv.status !== "open") return { ok: false, status: 409, error: "Only an open invoice can be edited." };
  const configured = configuredMethods(settings);
  const wantsFull = typeof body === "object" && body !== null && (body as Record<string, unknown>).full === true;
  const mode = directEditMode({ paymentCount: inv.invoice_payments.length, lineBookingsBookedAt: inv.line_bookings_booked_at });

  if (!wantsFull) {
    const edit = parseLimitedEdit(body, configured);
    if ("error" in edit) return { ok: false, status: 400, error: edit.error };
    const { error } = await supabase
      .from("invoices")
      .update({
        ...(edit.dueDate !== undefined ? { due_date: edit.dueDate } : {}),
        ...(edit.methods !== undefined ? { payment_methods: edit.methods } : {}),
        ...(edit.autoReminders !== undefined ? { auto_reminders: edit.autoReminders } : {}),
      })
      .eq("id", id);
    if (error) {
      console.error("direct invoice limited edit failed:", error);
      return { ok: false, status: 500, error: "Couldn't save the change." };
    }
    // A new due date restarts the reminder schedule.
    if (edit.dueDate !== undefined && edit.dueDate !== inv.due_date) {
      await supabase.from("invoice_reminders").delete().eq("invoice_id", id);
    }
    return { ok: true, invoice: (await loadDirectInvoice(supabase, id))!, mode: "limited" };
  }

  if (mode !== "full") {
    return { ok: false, status: 409, error: "This invoice has payments or booked sessions — only the due date, payment methods and reminders can change." };
  }
  const payload = parseCreatePayload(body);
  if (!payload || payload.provider !== "direct") return { ok: false, status: 400, error: "Invalid invoice." };
  const prepared = await prepareLineItems(supabase, payload);
  if (!prepared.ok) return { ok: false, status: prepared.status, error: prepared.error };
  const totalCents = prepared.lineItems.reduce((s, i) => s + i.amountCents, 0);
  const options = parseDirectOptions(payload.direct, totalCents, configured);
  if ("error" in options) return { ok: false, status: 400, error: options.error };

  const { error: updateError } = await supabase
    .from("invoices")
    .update({
      client_name: payload.clientName,
      client_email: payload.clientEmail,
      client_phone: payload.clientPhone,
      booking_id: payload.bookingId,
      due_date: payload.dueDate ?? inv.due_date,
      payment_methods: options.methods,
      deposit_cents: options.depositCents,
      auto_reminders: options.autoReminders,
      line_bookings: prepared.lineBookings,
      source_lines: payload.lineItems,
      booking_notes: payload.bookingNotes,
      location: prepared.lineBookings.length > 0 ? (payload.location ?? STUDIO_ADDRESS) : null,
    })
    .eq("id", id);
  if (updateError) {
    console.error("direct invoice edit failed:", updateError);
    return { ok: false, status: 500, error: "Couldn't save the invoice." };
  }
  await supabase.from("invoice_line_items").delete().eq("invoice_id", id);
  const { error: itemsError } = await supabase.from("invoice_line_items").insert(
    prepared.lineItems.map((item, index) => ({ invoice_id: id, description: item.description.trim(), amount_cents: item.amountCents, sort_order: index })),
  );
  if (itemsError) {
    console.error("direct invoice line items replace failed:", itemsError);
    return { ok: false, status: 500, error: "Saved the invoice, but its line items failed — open it and save again." };
  }
  if ((payload.dueDate ?? inv.due_date) !== inv.due_date) {
    await supabase.from("invoice_reminders").delete().eq("invoice_id", id);
  }
  const updated = (await loadDirectInvoice(supabase, id))!;
  if ((body as Record<string, unknown>).sendUpdate === true) {
    await sendDirectInvoiceEmails(updated, settings, { updated: true });
  }
  return { ok: true, invoice: updated, mode: "full" };
}
```

New store imports: `canVoidDirect`, `directEditMode`, `parseLimitedEdit`, `parseDirectOptions`, `type DirectEditMode` from `@/lib/directInvoices`; `configuredMethods` from `@/lib/paymentSettings`; `parseCreatePayload`, `prepareLineItems` from `@/lib/invoicePayload`.

- [ ] **Step 2: PATCH route** `app/api/admin/invoices/[id]/route.ts`

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { editDirectInvoice } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  try {
    const supabase = getSupabaseClient();
    const settings = await getPaymentSettings(supabase);
    const result = await editDirectInvoice(supabase, id, await request.json().catch(() => null), settings);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ invoice: result.invoice, mode: result.mode });
  } catch (err) {
    console.error("edit invoice failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
```

- [ ] **Step 3: Branch the void and resend routes**

In `void/route.ts`, change the select to `"id, stripe_invoice_id, status, payment_provider"`. Right after the not-found check, add:

```ts
  if (invoice.payment_provider === "direct") {
    const result = await voidDirectInvoice(supabase, id);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true });
  }
```

In `resend/route.ts`, change the select to include `payment_provider`. After the not-found and open checks, add:

```ts
  if (invoice.payment_provider === "direct") {
    try {
      const inv = await loadDirectInvoice(supabase, id);
      if (!inv) return Response.json({ error: "Invoice not found." }, { status: 404 });
      const sent = await sendDirectInvoiceEmails(inv, await getPaymentSettings(supabase), { updated: false });
      if (!sent.clientOk) return Response.json({ error: "Failed to send email." }, { status: 502 });
      return Response.json({ ok: true });
    } catch (err) {
      console.error("direct invoice resend failed:", err);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
  }
```

(The existing Stripe code follows, unchanged.)

- [ ] **Step 4: Booking cancel → direct invoices**

In `lib/adminBooking.ts`, next to `SHARED_INVOICE_KEPT_OPEN`:

```ts
// Cancel note when the canceled booking's direct invoice already has
// payments recorded: it's left open for the owner to settle (refund or keep).
export const DIRECT_INVOICE_HAS_PAYMENTS =
  "Invoice has payments recorded, so it was left open — refund the client directly if needed, then void it.";
```

In `lib/adminBookingInvoice.ts` `voidOpenInvoicesForBooking`: change the invoice select to `"id, stripe_invoice_id, payment_provider"`. Inside the loop, right after the `SHARED_INVOICE_KEPT_OPEN` check and before the Stripe `try`, add:

```ts
      if (inv.payment_provider === "direct") {
        const { count: paymentCount, error: paymentsError } = await supabase
          .from("invoice_payments")
          .select("id", { count: "exact", head: true })
          .eq("invoice_id", inv.id);
        if (paymentsError) {
          console.error(`Payments check failed for invoice ${inv.id}:`, paymentsError);
          errors.push("Couldn't check the invoice's payments; it was left open.");
          continue;
        }
        if ((paymentCount ?? 0) > 0) {
          errors.push(DIRECT_INVOICE_HAS_PAYMENTS);
          continue;
        }
        const { error: voidError } = await supabase
          .from("invoices")
          .update({ status: "void" })
          .eq("id", inv.id)
          .eq("status", "open");
        if (voidError) {
          console.error(`Direct invoice void failed for ${inv.id}:`, voidError);
          errors.push("Failed to void the invoice.");
        }
        continue;
      }
```

Import `DIRECT_INVOICE_HAS_PAYMENTS`. Also update `SHARED_INVOICE_KEPT_OPEN`'s text from "adjust it in Stripe if needed." to "adjust it if needed.", since it now covers both kinds. In `app/admin/bookings/[id]/CancelPanel.tsx`, render `DIRECT_INVOICE_HAS_PAYMENTS` with the same muted styling it already uses for `SHARED_INVOICE_KEPT_OPEN`: extend that equality check to `r.error === SHARED_INVOICE_KEPT_OPEN || r.error === DIRECT_INVOICE_HAS_PAYMENTS`.

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass. `tests/adminBooking.test.ts` may assert the old `SHARED_INVOICE_KEPT_OPEN` text. If so, update the expectation to the new text.

- [ ] **Step 6: Commit**

```bash
git add lib/directInvoiceStore.ts "app/api/admin/invoices/[id]" lib/adminBookingInvoice.ts lib/adminBooking.ts "app/admin/bookings/[id]/CancelPanel.tsx" tests
git commit -m "Void, resend, edit direct invoices; handle them on booking cancel

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Client invoice page + "I've sent payment"

**Files:**
- Create: `app/invoice/[token]/page.tsx`, `app/invoice/[token]/CopyButton.tsx`, `app/invoice/[token]/InvoicePageActions.tsx`, `app/api/invoice/[token]/report/route.ts`, `app/api/admin/invoices/[id]/reports/dismiss/route.ts`
- Modify: `lib/email.ts` (owner note), `next.config.ts` (headers), `app/globals.css` (print)

**Interfaces:**
- Consumes: `loadDirectInvoiceByToken`, `directSummary`, `businessToday` (Task 5); `getPaymentSettings`, `maskAccount` (Task 3); `parsePaymentReport`, `MAX_OPEN_REPORTS`, `METHOD_LABELS` (Task 2); `checkRateLimit`, `getClientIp` (`lib/rateLimit.ts`).
- Produces: `sendOwnerNote({ subject, lines, link }): Promise<{ ok: true } | { ok: false; error: string }>` in `lib/email.ts` (also used by Task 12).

- [ ] **Step 1: `sendOwnerNote` in `lib/email.ts`**

Put it near the other owner notifications:

```ts
// Short plain notification to the owner (payment reports, reminder copies).
export async function sendOwnerNote(params: {
  subject: string;
  lines: string[];
  link?: { label: string; url: string };
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };
  const resend = new Resend(apiKey);
  const textLines = [...params.lines, ...(params.link ? ["", `${params.link.label}:`, params.link.url] : [])];
  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      subject: params.subject,
      text: textLines.join("\n"),
      html:
        params.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") +
        (params.link ? `<p><a href="${escapeHtml(params.link.url)}">${escapeHtml(params.link.label)}</a></p>` : ""),
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}
```

- [ ] **Step 2: Report route** `app/api/invoice/[token]/report/route.ts`

```ts
import { getSupabaseClient } from "@/lib/supabase";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { loadDirectInvoiceByToken } from "@/lib/directInvoiceStore";
import { MAX_OPEN_REPORTS, METHOD_LABELS, parsePaymentReport } from "@/lib/directInvoices";
import { formatCents } from "@/lib/format";
import { sendOwnerNote } from "@/lib/email";
import { SITE_URL } from "@/lib/seo";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// The only public write for direct invoices: a client says they've paid.
// It never changes paid status — the owner confirms by recording the payment.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return Response.json({ error: "Not found." }, { status: 404 });

  const { allowed } = await checkRateLimit({ ip: getClientIp(request), endpoint: "invoice-report", maxHits: 5, windowMinutes: 60 });
  if (!allowed) return Response.json({ error: "Too many requests. Please try again later." }, { status: 429 });

  const supabase = getSupabaseClient();
  let inv;
  try {
    inv = await loadDirectInvoiceByToken(supabase, token);
  } catch (err) {
    console.error("invoice report lookup failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (!inv || inv.status !== "open") return Response.json({ error: "This invoice isn't open." }, { status: 404 });

  const input = parsePaymentReport(await request.json().catch(() => null), inv.payment_methods);
  if ("error" in input) return Response.json({ error: input.error }, { status: 400 });
  if (input.kind === "spam") return Response.json({ ok: true });

  const { count, error: countError } = await supabase
    .from("invoice_payment_reports")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", inv.id)
    .is("resolved_at", null);
  if (countError) {
    console.error("open report count failed:", countError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if ((count ?? 0) >= MAX_OPEN_REPORTS) {
    return Response.json({ error: "We've got your earlier message and will confirm soon." }, { status: 429 });
  }

  const { error } = await supabase.from("invoice_payment_reports").insert({
    invoice_id: inv.id,
    method: input.method,
    amount_cents: input.amountCents,
    note: input.note,
  });
  if (error) {
    console.error("invoice report insert failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const amount = input.amountCents ? formatCents(input.amountCents) : "a payment";
  const note = await sendOwnerNote({
    subject: `${inv.client_name} says they paid ${inv.invoice_number}`,
    lines: [
      `${inv.client_name} says they sent ${amount} via ${METHOD_LABELS[input.method]} for ${inv.invoice_number}.`,
      ...(input.note ? [`Their note: ${input.note}`] : []),
      "Check your account, then record the payment in Admin → Invoices.",
    ],
    link: { label: "Open invoices", url: `${SITE_URL}/admin/invoices` },
  });
  if (!note.ok) console.error("Payment report owner email failed:", note.error);
  return Response.json({ ok: true });
}
```

Dismiss route `app/api/admin/invoices/[id]/reports/dismiss/route.ts`:

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  const { error } = await getSupabaseClient()
    .from("invoice_payment_reports")
    .update({ resolved_at: new Date().toISOString() })
    .eq("invoice_id", id)
    .is("resolved_at", null);
  if (error) {
    console.error("dismiss reports failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
```

- [ ] **Step 3: Client components**

`app/invoice/[token]/CopyButton.tsx`:

```tsx
"use client";

import { useState } from "react";

export default function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-print-hide
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard blocked — the value is still visible to copy by hand */
        }
      }}
      className="ml-3 text-xs text-muted underline-offset-4 hover:text-foreground hover:underline"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
```

`app/invoice/[token]/InvoicePageActions.tsx`: a "Save as PDF" button plus the report form.

```tsx
"use client";

import { useState, type FormEvent } from "react";
import { METHOD_LABELS, type DirectMethod } from "@/lib/directInvoices";

const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";

export function PrintButton() {
  return (
    <button type="button" data-print-hide onClick={() => window.print()} className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline">
      Save as PDF / print
    </button>
  );
}

export function ReportPaymentForm({ token, methods, alreadyReported }: { token: string; methods: DirectMethod[]; alreadyReported: boolean }) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<DirectMethod>(methods[0]);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">(alreadyReported ? "done" : "idle");
  const [error, setError] = useState("");

  if (state === "done") {
    return <p data-print-hide className="text-sm text-foreground">Payment reported — we&apos;ll confirm as soon as it arrives.</p>;
  }
  if (!open) {
    return (
      <button type="button" data-print-hide onClick={() => setOpen(true)} className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background">
        I&apos;ve sent payment
      </button>
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amountCents = amount.trim() ? Math.round(Number(amount) * 100) : null;
    if (amountCents !== null && (!Number.isFinite(amountCents) || amountCents <= 0)) {
      setError("Enter a valid amount, or leave it blank.");
      return;
    }
    setState("sending");
    setError("");
    try {
      const res = await fetch(`/api/invoice/${token}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, amountCents, note, website }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setState("error");
        return;
      }
      setState("done");
    } catch {
      setError("Something went wrong. Please try again.");
      setState("error");
    }
  }

  return (
    <form onSubmit={submit} data-print-hide className="space-y-4 border border-border p-6">
      <div>
        <label htmlFor="report-method" className={LABEL}>How did you pay?</label>
        <select id="report-method" value={method} onChange={(e) => setMethod(e.target.value as DirectMethod)} className={FIELD}>
          {methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="report-amount" className={LABEL}>Amount ($, optional)</label>
        <input id="report-amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={FIELD} />
      </div>
      <div>
        <label htmlFor="report-note" className={LABEL}>Note (optional)</label>
        <textarea id="report-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </div>
      {/* Honeypot: hidden from people, filled in by bots. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" aria-hidden="true" />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={state === "sending"} className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background">
        {state === "sending" ? "Sending…" : "Let us know"}
      </button>
    </form>
  );
}
```

- [ ] **Step 4: The page** `app/invoice/[token]/page.tsx`

```tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { businessToday, directSummary, loadDirectInvoiceByToken } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { formatBusinessDate, formatCents, formatDateOnly, formatPhoneDisplay } from "@/lib/format";
import { BUSINESS } from "@/lib/seo";
import CopyButton from "./CopyButton";
import { PrintButton, ReportPaymentForm } from "./InvoicePageActions";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const H2 = "mb-3 text-xs uppercase tracking-[0.3em] text-muted";
const CARD = "border border-border p-5";

export function generateMetadata(): Metadata {
  return { title: "Invoice", robots: { index: false, follow: false } };
}

function Row({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="text-muted">{label}:</span>
      <span className="font-medium text-foreground">{value}</span>
      {copy && <CopyButton value={value} label={label} />}
    </p>
  );
}

export default async function InvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) notFound();
  const supabase = getSupabaseClient();
  const inv = await loadDirectInvoiceByToken(supabase, token);
  if (!inv) notFound();

  if (inv.status === "void") {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 py-24 text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Invoice {inv.invoice_number}</p>
        <h1 className="font-serif text-3xl italic text-foreground">This invoice has been canceled</h1>
        <p className="mt-4 text-muted">No payment is due. Questions? Email {BUSINESS.email}.</p>
      </div>
    );
  }

  const [settings, { count: openReports }] = await Promise.all([
    getPaymentSettings(supabase),
    supabase.from("invoice_payment_reports").select("id", { count: "exact", head: true }).eq("invoice_id", inv.id).is("resolved_at", null),
  ]);
  const summary = directSummary(inv, businessToday());
  const depositDue = inv.deposit_cents !== null && summary.paidCents < inv.deposit_cents ? inv.deposit_cents - summary.paidCents : null;
  const memo = inv.invoice_number;

  return (
    <div data-print-invoice className="mx-auto w-full max-w-2xl px-6 py-16 sm:px-10">
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">{BUSINESS.name} · Invoice</p>
          <h1 className="font-serif text-4xl italic text-foreground">{inv.invoice_number}</h1>
          <p className="mt-3 text-sm text-muted">
            Billed to {inv.client_name} · Issued {formatBusinessDate(inv.created_at)}
            {inv.due_date && <> · Due {formatDateOnly(inv.due_date)}</>}
          </p>
        </div>
        <PrintButton />
      </div>

      {summary.status === "paid" && <p className="mb-8 border border-border p-4 text-foreground">Paid in full — thank you!</p>}
      {summary.status === "partial" && <p className="mb-8 border border-border p-4 text-foreground">Partially paid · {formatCents(summary.balanceCents)} remaining</p>}
      {summary.overdue && <p className="mb-8 border border-red-700 p-4 text-red-700">This invoice is past due.</p>}

      <section className="mb-10">
        <div className="border-t border-border">
          {inv.invoice_line_items.map((item) => (
            <div key={item.id} className="flex justify-between gap-6 border-b border-border/60 py-3 text-sm">
              <span className="text-foreground">{item.description}</span>
              <span className="text-foreground">{formatCents(item.amount_cents)}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-1 text-right text-sm">
          <p className="text-muted">Total {formatCents(summary.totalCents)}</p>
          {summary.paidCents > 0 && <p className="text-muted">Paid {formatCents(summary.paidCents)}</p>}
          <p className="text-lg text-foreground">Balance due {formatCents(summary.balanceCents)}</p>
        </div>
        {inv.line_bookings.length > 0 && inv.location && <p className="mt-4 text-sm text-muted">Session location: {inv.location}</p>}
      </section>

      {summary.balanceCents > 0 && (
        <section className="mb-10 space-y-4">
          <h2 className={H2}>How to pay</h2>
          {depositDue !== null && (
            <p className="text-sm text-foreground">
              A deposit of {formatCents(depositDue)} reserves your date{inv.line_bookings.length > 0 ? " — your sessions are confirmed as soon as it arrives" : ""}.
              The rest is due {inv.due_date ? `by ${formatDateOnly(inv.due_date)}` : "later"}.
            </p>
          )}
          <p className="text-sm text-muted">Please include <span className="text-foreground">{memo}</span> in the memo so we can match your payment.</p>
          {inv.payment_methods.includes("zelle") && settings.zelleContact && (
            <div className={CARD}><p className="mb-2 text-foreground">Zelle</p><Row label="Send to" value={settings.zelleContact} copy /><Row label="Memo" value={memo} copy /></div>
          )}
          {inv.payment_methods.includes("venmo") && settings.venmoHandle && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Venmo</p>
              <Row label="Handle" value={`@${settings.venmoHandle}`} copy />
              <Row label="Note" value={memo} copy />
              <a data-print-hide href={`https://venmo.com/u/${encodeURIComponent(settings.venmoHandle)}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-accent hover:underline">Open in Venmo</a>
            </div>
          )}
          {inv.payment_methods.includes("check") && settings.checkPayableTo && settings.checkMailAddress && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Check</p>
              <Row label="Payable to" value={settings.checkPayableTo} />
              <Row label="Mail to" value={settings.checkMailAddress} copy />
              <Row label="Memo line" value={memo} />
            </div>
          )}
          {inv.payment_methods.includes("bank_transfer") && settings.routingNumber && settings.accountNumber && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Bank transfer (ACH / wire)</p>
              {settings.bankName && <Row label="Bank" value={settings.bankName} />}
              {settings.bankAccountName && <Row label="Account name" value={settings.bankAccountName} copy />}
              <Row label="Routing number" value={settings.routingNumber} copy />
              <Row label="Account number" value={settings.accountNumber} copy />
              {settings.accountType && <Row label="Account type" value={settings.accountType === "checking" ? "Checking" : "Savings"} />}
              <Row label="Reference" value={memo} copy />
            </div>
          )}
          {settings.extraInstructions && <p className="whitespace-pre-line text-sm text-muted">{settings.extraInstructions}</p>}
          <p className="border-l-2 border-accent pl-4 text-sm text-foreground">
            We will never email you new bank details. If you get a message saying our account changed, call us at{" "}
            {formatPhoneDisplay(BUSINESS.telephone)} before sending money.
          </p>
          <ReportPaymentForm token={token} methods={inv.payment_methods} alreadyReported={(openReports ?? 0) > 0} />
        </section>
      )}

      <p className="text-sm text-muted">Questions? Email {BUSINESS.email}.</p>
    </div>
  );
}
```

Check `formatPhoneDisplay`'s signature in `lib/format.ts` (it takes the telephone string). If it differs, call it the way `components/Footer.tsx` does.

- [ ] **Step 5: Headers and print CSS**

In `next.config.ts` `headers()`, append a second entry **after** the `/(.*)` one. When two entries set the same key, the later one wins (Next docs: "Headers → Header, Cookie, and Query Matching"; confirm in `node_modules/next/dist/docs/`).

```ts
      {
        source: "/invoice/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
```

Append to `app/globals.css`:

```css
/* /invoice/[token]: print just the invoice. */
@media print {
  body:has([data-print-invoice]) header,
  body:has([data-print-invoice]) footer,
  [data-print-hide] {
    display: none !important;
  }
  body:has([data-print-invoice]) main {
    padding-top: 0 !important;
  }
}
```

- [ ] **Step 6: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: pass. Then `npm run dev` and open `/invoice/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` (43 chars): it must 404. `/invoice/short` must also 404.

- [ ] **Step 7: Commit**

```bash
git add app/invoice "app/api/invoice" "app/api/admin/invoices/[id]/reports" lib/email.ts next.config.ts app/globals.css
git commit -m "Add client invoice page with payment details and payment reports

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Invoice form: Stripe/Direct choice, methods, deposit, reminders, edit & duplicate

**Files:**
- Create: `app/admin/invoices/DirectInvoiceFields.tsx`
- Modify: `app/admin/invoices/InvoiceForm.tsx`

**Interfaces:**
- Consumes: `PaymentSetup` (Task 3); `DIRECT_METHODS`, `METHOD_LABELS`, `VENMO_WARNING_CENTS`, `SourceLine`, `InvoiceProvider`, `DirectMethod` (Task 2).
- Produces:
  - `type DirectFieldsState = { provider: InvoiceProvider; methods: DirectMethod[]; deposit: string; autoReminders: boolean }`
  - `type InvoiceFormInitial = { provider: InvoiceProvider; clientName: string; clientEmail: string; clientPhone: string; bookingId: string | null; lines: SourceLine[]; dueDate: string; location: string; notes: string; methods: DirectMethod[]; depositCents: number | null; autoReminders: boolean }`
  - `InvoiceForm` new props: `paymentSetup: PaymentSetup`, `initial?: InvoiceFormInitial`, `editInvoiceId?: string` (PATCH with `full: true` when set)

- [ ] **Step 1: `DirectInvoiceFields.tsx`**

```tsx
"use client";

import { DIRECT_METHODS, METHOD_LABELS, VENMO_WARNING_CENTS, type DirectMethod, type InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

export type DirectFieldsState = { provider: InvoiceProvider; methods: DirectMethod[]; deposit: string; autoReminders: boolean };

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";

export function initialDirectFields(setup: PaymentSetup): DirectFieldsState {
  return { provider: setup.defaultProvider, methods: [...setup.configuredMethods], deposit: "", autoReminders: true };
}

export default function DirectInvoiceFields({
  value,
  onChange,
  setup,
  totalCents,
  providerLocked = false,
}: {
  value: DirectFieldsState;
  onChange: (next: DirectFieldsState) => void;
  setup: PaymentSetup;
  totalCents: number;
  providerLocked?: boolean; // editing an existing invoice
}) {
  const set = (patch: Partial<DirectFieldsState>) => onChange({ ...value, ...patch });
  const directAvailable = setup.configuredMethods.length > 0;
  const toggle = (m: DirectMethod) =>
    set({ methods: value.methods.includes(m) ? value.methods.filter((x) => x !== m) : [...value.methods, m] });

  return (
    <fieldset className="space-y-4">
      <legend className={LABEL}>Payment</legend>
      {!providerLocked && (
        <div className="flex flex-wrap gap-6 text-sm text-foreground">
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={value.provider === "direct"} disabled={!directAvailable} onChange={() => set({ provider: "direct" })} />
            Direct (no fees)
            {!directAvailable && (
              <a href="/admin/payment-details" className="text-xs text-accent hover:underline">set up</a>
            )}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={value.provider === "stripe"} onChange={() => set({ provider: "stripe" })} />
            Stripe (card, ~3% fee)
          </label>
        </div>
      )}
      {value.provider === "direct" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4 text-sm">
            {DIRECT_METHODS.map((m) => {
              const ready = setup.configuredMethods.includes(m);
              return (
                <label key={m} className={`flex items-center gap-2 ${ready ? "text-foreground" : "text-muted"}`}>
                  <input type="checkbox" checked={value.methods.includes(m)} disabled={!ready} onChange={() => toggle(m)} />
                  {METHOD_LABELS[m]}
                  {!ready && <a href="/admin/payment-details" className="text-xs text-accent hover:underline">set up</a>}
                </label>
              );
            })}
          </div>
          {value.methods.includes("venmo") && totalCents > VENMO_WARNING_CENTS && (
            <p className="text-xs text-amber-700">⚠ Venmo charges business profiles a fee to receive money. For an invoice this size, Zelle or bank transfer are free.</p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="deposit" className={LABEL}>Deposit to reserve ($, optional)</label>
              <input id="deposit" type="number" min="0.01" step="0.01" value={value.deposit} onChange={(e) => set({ deposit: e.target.value })} className={FIELD} />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm text-foreground">
              <input type="checkbox" checked={value.autoReminders} onChange={(e) => set({ autoReminders: e.target.checked })} />
              Automatic reminders
            </label>
          </div>
        </div>
      )}
    </fieldset>
  );
}
```

- [ ] **Step 2: Wire it into `InvoiceForm.tsx`**

Make these changes, and keep everything else as it is:

1. Props: add `paymentSetup: PaymentSetup`, `initial?: InvoiceFormInitial`, `editInvoiceId?: string`. Export `InvoiceFormInitial` (shape in Interfaces).
2. Seed state from `initial` when it's present: `clientName`, `clientEmail`, `phone`, `bookingMode` (`initial.bookingId ? "existing" : "none"`), `selectedBookingId`, `dueDate`, `location`, `notes`. For `lineItems`, use `initial.lines.length ? initial.lines.map(sourceLineToFormLine) : [EMPTY_LINE_ITEM]` with:

```ts
function sourceLineToFormLine(l: SourceLine): LineItem {
  return {
    date: l.date ?? "",
    startTime: l.booking?.startTime ?? "",
    appointmentTypeId: l.booking?.appointmentTypeId ?? "",
    description: l.description,
    amount: (l.amountCents / 100).toFixed(2),
  };
}
```

   Seed `direct` state with `initial ? { provider: initial.provider, methods: initial.methods, deposit: initial.depositCents ? (initial.depositCents / 100).toFixed(2) : "", autoReminders: initial.autoReminders } : initialDirectFields(paymentSetup)`. Also add `const [sendUpdate, setSendUpdate] = useState(true);`.
3. Compute `const totalCents = lineItems.reduce((s, i) => s + (Number(i.amount) > 0 ? Math.round(Number(i.amount) * 100) : 0), 0);`.
4. Render `<DirectInvoiceFields value={direct} onChange={setDirect} setup={paymentSetup} totalCents={totalCents} providerLocked={!!editInvoiceId} />` just above the due-date field.
5. Render the billing-address block only when `direct.provider === "stripe"`. When direct, send `billingAddress: null`.
6. Validate in `handleSubmit` before the fetch. If `direct.provider === "direct"`: `direct.methods.length === 0` → error "Choose at least one payment method."; a non-empty deposit that isn't a positive number → error "Enter a valid deposit."; a deposit in cents greater than `totalCents` → error "The deposit can't be more than the total."
7. Add to the request body: `provider: direct.provider` and `direct: direct.provider === "direct" ? { methods: direct.methods, depositCents: direct.deposit ? Math.round(Number(direct.deposit) * 100) : null, autoReminders: direct.autoReminders } : null`.
8. When `editInvoiceId` is set, send `PATCH /api/admin/invoices/${editInvoiceId}` with the body plus `full: true, sendUpdate`, and show `<label><input type="checkbox" checked={sendUpdate} …/> Email the updated invoice to the client</label>` above submit. The submit label is `editInvoiceId ? "Save changes" : "Send invoice"`.
9. After a successful create, if the response has `emailFailed: true`, call `window.alert` **not allowed**: instead keep the form open and show the inline message "Invoice created, but the email didn't send — copy the link from the list and send it yourself." Then call `router.refresh()` and `onDone()` after 4 seconds via `setTimeout`.

- [ ] **Step 3: Verify**

Run: `npx tsc --noEmit && npm run lint && npm test`
Expected: tsc fails only in `InvoiceList.tsx` (missing `paymentSetup` prop). Task 10 fixes that in the next commit, so make Task 10 a separate commit but run Task 10 right after. If you'd rather keep every commit green, pass a temporary `paymentSetup={{ configuredMethods: [], defaultProvider: "stripe" }}` in `InvoiceList.tsx` now and replace it in Task 10.

- [ ] **Step 4: Commit**

```bash
git add app/admin/invoices/DirectInvoiceFields.tsx app/admin/invoices/InvoiceForm.tsx app/admin/invoices/InvoiceList.tsx
git commit -m "Invoice form: choose Direct or Stripe, methods, deposit, reminders, edit mode

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Invoice list — status, payments panel, edit & duplicate

**Files:**
- Modify: `lib/directInvoices.ts`, `tests/directInvoices.test.ts`, `app/admin/invoices/InvoiceForm.tsx` (type import only), `app/admin/invoices/InvoiceList.tsx`, `app/admin/invoices/page.tsx`
- Create: `app/admin/invoices/DirectInvoicePanel.tsx`

**Interfaces:**
- Consumes: `summarizeDirectInvoice`, `sumCents`, `canVoidDirect`, `directEditMode`, `RECORD_METHODS`, `DIRECT_METHODS`, `METHOD_LABELS`, types (Task 2); `PaymentSetup`, `paymentSetupOf`, `EMPTY_PAYMENT_SETTINGS` (Task 3); `getPaymentSettings` (Task 3); `businessToday` (Task 5); routes from Tasks 6–8 (`POST /api/admin/invoices/[id]/payments`, `DELETE …/payments/[paymentId]`, `PATCH /api/admin/invoices/[id]`, `POST …/reports/dismiss`); `InvoiceForm` props from Task 9.
- Produces (in `lib/directInvoices.ts`):
  - `REMINDER_LABELS: Record<ReminderKind, string>` (also used by Task 12)
  - `directStatusLabel(summary: DirectSummary): string` (also used by Task 13)
  - `type InvoiceFormInitial` (moved here from `InvoiceForm.tsx`; same shape as Task 9)
  - `type InvoiceForForm`, `formInitialFromInvoice(inv, mode: "edit" | "duplicate", configured: DirectMethod[]): InvoiceFormInitial`

- [ ] **Step 1: Write the failing tests** (append to `tests/directInvoices.test.ts`; add `directStatusLabel`, `formInitialFromInvoice` and `type DirectMethod` to its import)

```ts
describe("directStatusLabel", () => {
  const s = { paidCents: 0, balanceCents: 0, overdue: false };
  it("labels each state", () => {
    expect(directStatusLabel({ ...s, status: "void" })).toBe("Void");
    expect(directStatusLabel({ ...s, status: "paid" })).toBe("Paid");
    expect(directStatusLabel({ ...s, status: "open", balanceCents: 120000 })).toBe("Open");
    expect(directStatusLabel({ ...s, status: "partial", paidCents: 60000, balanceCents: 60000 })).toBe("Partial · $600.00 due");
    expect(directStatusLabel({ ...s, status: "partial", paidCents: 60000, balanceCents: 60000, overdue: true })).toBe(
      "Overdue · $600.00 due",
    );
    expect(directStatusLabel({ ...s, status: "open", balanceCents: 120000, overdue: true })).toBe("Overdue · $1,200.00 due");
  });
});

describe("formInitialFromInvoice", () => {
  const inv = {
    payment_provider: "direct" as const,
    client_name: "Jane Smith",
    client_email: "jane@example.com",
    client_phone: "9015550100",
    booking_id: "b1",
    due_date: "2027-01-09",
    location: "Studio",
    booking_notes: "Bring props",
    payment_methods: ["zelle", "venmo"] as DirectMethod[],
    deposit_cents: 20000,
    auto_reminders: false,
    source_lines: [
      {
        description: "Portraits",
        date: "2027-01-02",
        amountCents: 50000,
        booking: { appointmentTypeId: "t1", date: "2027-01-02", startTime: "10:00" },
      },
    ],
    invoice_line_items: [{ description: "Jan 2 — Portraits", amount_cents: 50000, sort_order: 0 }],
  };

  it("edit keeps everything", () => {
    expect(formInitialFromInvoice(inv, "edit", ["zelle", "venmo"])).toEqual({
      provider: "direct",
      clientName: "Jane Smith",
      clientEmail: "jane@example.com",
      clientPhone: "9015550100",
      bookingId: "b1",
      lines: inv.source_lines,
      dueDate: "2027-01-09",
      location: "Studio",
      notes: "Bring props",
      methods: ["zelle", "venmo"],
      depositCents: 20000,
      autoReminders: false,
    });
  });

  it("duplicate drops dates, bookings, the linked booking and the deposit", () => {
    const d = formInitialFromInvoice(inv, "duplicate", ["zelle", "venmo"]);
    expect(d.lines).toEqual([{ description: "Portraits", date: null, amountCents: 50000, booking: null }]);
    expect(d).toMatchObject({ bookingId: null, dueDate: "", location: "", notes: "", depositCents: null, clientName: "Jane Smith" });
  });

  it("falls back to stored line items (Stripe rows) and to the configured methods", () => {
    const stripe = { ...inv, payment_provider: "stripe" as const, source_lines: null, payment_methods: null };
    const d = formInitialFromInvoice(stripe, "duplicate", ["zelle"]);
    expect(d.provider).toBe("stripe");
    expect(d.lines).toEqual([{ description: "Jan 2 — Portraits", date: null, amountCents: 50000, booking: null }]);
    expect(d.methods).toEqual(["zelle"]);
  });

  it("drops methods that are no longer set up", () => {
    expect(formInitialFromInvoice(inv, "edit", ["zelle"]).methods).toEqual(["zelle"]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/directInvoices.test.ts`
Expected: FAIL — `directStatusLabel` / `formInitialFromInvoice` are not exported.

- [ ] **Step 3: Implement in `lib/directInvoices.ts`** (append)

```ts
export const REMINDER_LABELS: Record<ReminderKind, string> = {
  before_due: "Due-soon reminder",
  overdue_1: "Past-due reminder",
  overdue_7: "Final reminder",
};

export function directStatusLabel(s: DirectSummary): string {
  if (s.status === "void") return "Void";
  if (s.status === "paid") return "Paid";
  const due = `${formatCents(s.balanceCents)} due`;
  if (s.overdue) return `Overdue · ${due}`;
  if (s.status === "partial") return `Partial · ${due}`;
  return "Open";
}

// What the invoice form is seeded with for edit / duplicate.
export type InvoiceFormInitial = {
  provider: InvoiceProvider;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  bookingId: string | null;
  lines: SourceLine[];
  dueDate: string;
  location: string;
  notes: string;
  methods: DirectMethod[];
  depositCents: number | null;
  autoReminders: boolean;
};

// The invoice-row columns the form needs (Stripe rows have nulls for the
// direct-only columns).
export type InvoiceForForm = {
  payment_provider: InvoiceProvider | null;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  booking_id: string | null;
  due_date: string | null;
  location: string | null;
  booking_notes: string | null;
  payment_methods: DirectMethod[] | null;
  deposit_cents: number | null;
  auto_reminders: boolean | null;
  source_lines: SourceLine[] | null;
  invoice_line_items: { description: string; amount_cents: number; sort_order?: number | null }[];
};

// Edit keeps everything. Duplicate keeps the client and line items but not
// dates, bookings, the linked booking or the deposit (spec Addition #7).
export function formInitialFromInvoice(
  inv: InvoiceForForm,
  mode: "edit" | "duplicate",
  configured: DirectMethod[],
): InvoiceFormInitial {
  const stored: SourceLine[] = inv.source_lines?.length
    ? inv.source_lines
    : [...inv.invoice_line_items]
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((i) => ({ description: i.description, date: null, amountCents: i.amount_cents, booking: null }));
  const duplicate = mode === "duplicate";
  const kept = (inv.payment_methods ?? []).filter((m) => configured.includes(m));
  return {
    provider: inv.payment_provider === "direct" ? "direct" : "stripe",
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    clientPhone: inv.client_phone ?? "",
    bookingId: duplicate ? null : inv.booking_id,
    lines: duplicate ? stored.map((l) => ({ ...l, date: null, booking: null })) : stored,
    dueDate: duplicate ? "" : (inv.due_date ?? ""),
    location: duplicate ? "" : (inv.location ?? ""),
    notes: duplicate ? "" : (inv.booking_notes ?? ""),
    methods: kept.length ? kept : [...configured],
    depositCents: duplicate ? null : inv.deposit_cents,
    autoReminders: inv.auto_reminders ?? true,
  };
}
```

In `app/admin/invoices/InvoiceForm.tsx`, delete the local `InvoiceFormInitial` type from Task 9 and replace it with:

```ts
import type { InvoiceFormInitial } from "@/lib/directInvoices";
export type { InvoiceFormInitial };
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/directInvoices.test.ts`
Expected: PASS.

- [ ] **Step 5: Create `app/admin/invoices/DirectInvoicePanel.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents, formatDateOnly, formatBusinessDate } from "@/lib/format";
import {
  DIRECT_METHODS,
  METHOD_LABELS,
  RECORD_METHODS,
  REMINDER_LABELS,
  directEditMode,
  type DirectMethod,
  type DirectSummary,
  type RecordMethod,
  type ReminderKind,
} from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

export type PanelPayment = {
  id: string;
  amount_cents: number;
  method: RecordMethod;
  received_on: string;
  note: string | null;
};
export type PanelReport = {
  id: string;
  method: DirectMethod;
  amount_cents: number | null;
  note: string | null;
  created_at: string;
  resolved_at: string | null;
};
export type PanelReminder = { kind: ReminderKind; sent_at: string };
export type PanelInvoice = {
  id: string;
  status: string;
  hosted_invoice_url: string | null;
  due_date: string | null;
  payment_methods: DirectMethod[] | null;
  auto_reminders: boolean | null;
  line_bookings_booked_at: string | null;
  invoice_payments: PanelPayment[];
  invoice_payment_reports: PanelReport[];
  invoice_reminders: PanelReminder[];
};

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const LINK =
  "text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50";
const BUTTON =
  "border border-foreground px-4 py-1.5 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50";

const dollars = (cents: number) => (cents / 100).toFixed(2);

type SendResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

async function send(url: string, method: string, body?: unknown): Promise<SendResult> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data: Record<string, unknown> = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: typeof data.error === "string" ? data.error : "Something went wrong." };
    return { ok: true, data };
  } catch {
    return { ok: false, error: "Something went wrong." };
  }
}

export default function DirectInvoicePanel({
  invoice,
  summary,
  today,
  setup,
  onFullEdit,
}: {
  invoice: PanelInvoice;
  summary: DirectSummary;
  today: string;
  setup: PaymentSetup;
  onFullEdit: () => void;
}) {
  const router = useRouter();
  const [section, setSection] = useState<null | "record" | "edit" | "history">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null);

  const openReports = invoice.invoice_payment_reports
    .filter((r) => r.resolved_at === null)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const latestReport = openReports.at(-1) ?? null;
  const methods = invoice.payment_methods ?? [];
  const isOpen = invoice.status === "open" && summary.status !== "paid";

  // Record-payment form. A reported payment pre-fills method and amount.
  const [amount, setAmount] = useState(
    dollars(
      latestReport?.amount_cents && latestReport.amount_cents <= summary.balanceCents
        ? latestReport.amount_cents
        : summary.balanceCents,
    ),
  );
  const [method, setMethod] = useState<RecordMethod>(latestReport?.method ?? methods[0] ?? "zelle");
  const [receivedOn, setReceivedOn] = useState(today);
  const [note, setNote] = useState("");
  const [sendReceipt, setSendReceipt] = useState(true);

  // Limited edit (after a payment or booked session).
  const [editDue, setEditDue] = useState(invoice.due_date ?? "");
  const [editMethods, setEditMethods] = useState<DirectMethod[]>(methods);

  async function run(fn: () => Promise<SendResult>, success: (data: Record<string, unknown>) => string) {
    setBusy(true);
    setError("");
    setNotice("");
    const result = await fn();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setNotice(success(result.data));
    router.refresh();
    return true;
  }

  async function recordPayment() {
    const amountCents = Math.round(Number(amount) * 100);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      setError("Enter a payment amount.");
      return;
    }
    const ok = await run(
      () =>
        send(`/api/admin/invoices/${invoice.id}/payments`, "POST", {
          amountCents,
          method,
          receivedOn,
          note,
          sendReceipt,
        }),
      (data) => (data.receiptFailed ? "Payment recorded, but the receipt email didn't send." : "Payment recorded."),
    );
    if (ok) {
      setSection(null);
      setNote("");
    }
  }

  async function undo(paymentId: string) {
    setConfirmUndo(null);
    await run(() => send(`/api/admin/invoices/${invoice.id}/payments/${paymentId}`, "DELETE"), () => "Payment removed.");
  }

  async function saveLimitedEdit() {
    const ok = await run(
      () =>
        send(`/api/admin/invoices/${invoice.id}`, "PATCH", {
          ...(editDue ? { dueDate: editDue } : {}),
          methods: editMethods,
        }),
      () => "Saved.",
    );
    if (ok) setSection(null);
  }

  async function toggleReminders(on: boolean) {
    await run(
      () => send(`/api/admin/invoices/${invoice.id}`, "PATCH", { autoReminders: on }),
      () => (on ? "Automatic reminders on." : "Automatic reminders off."),
    );
  }

  async function copyLink() {
    if (!invoice.hosted_invoice_url) return;
    try {
      await navigator.clipboard.writeText(invoice.hosted_invoice_url);
      setNotice("Link copied.");
    } catch {
      setError("Couldn't copy — open the invoice with View and copy the address.");
    }
  }

  function startEdit() {
    setError("");
    if (directEditMode({ paymentCount: invoice.invoice_payments.length, lineBookingsBookedAt: invoice.line_bookings_booked_at }) === "full") {
      onFullEdit();
    } else {
      setSection(section === "edit" ? null : "edit");
    }
  }

  if (invoice.status === "void") return null;

  return (
    <div className="mt-3 space-y-3">
      {latestReport && (
        <div className="flex flex-wrap items-center gap-3 border border-accent/40 px-3 py-2 text-xs text-foreground">
          <span className="uppercase tracking-[0.15em] text-accent">Payment reported</span>
          <span className="text-muted">
            {METHOD_LABELS[latestReport.method]}
            {latestReport.amount_cents ? ` · ${formatCents(latestReport.amount_cents)}` : ""}
            {" · "}
            {formatBusinessDate(latestReport.created_at)}
            {latestReport.note ? ` · “${latestReport.note}”` : ""}
          </span>
          <button
            type="button"
            className={LINK}
            disabled={busy}
            onClick={() => void run(() => send(`/api/admin/invoices/${invoice.id}/reports/dismiss`, "POST"), () => "Dismissed.")}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {isOpen && (
          <button type="button" className={LINK} onClick={() => setSection(section === "record" ? null : "record")}>
            Record payment
          </button>
        )}
        <button type="button" className={LINK} onClick={() => setSection(section === "history" ? null : "history")}>
          Payments ({invoice.invoice_payments.length})
        </button>
        <button type="button" className={LINK} onClick={() => void copyLink()}>
          Copy link
        </button>
        {invoice.status === "open" && (
          <button type="button" className={LINK} onClick={startEdit}>
            Edit
          </button>
        )}
        {invoice.status === "open" && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={invoice.auto_reminders ?? true}
              disabled={busy}
              onChange={(e) => void toggleReminders(e.target.checked)}
            />
            Reminders
          </label>
        )}
      </div>

      {section === "record" && (
        <div className="space-y-3 border border-border p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor={`pay-amount-${invoice.id}`} className={LABEL}>Amount ($)</label>
              <input id={`pay-amount-${invoice.id}`} type="number" min="0.01" step="0.01" value={amount}
                onChange={(e) => setAmount(e.target.value)} className={FIELD} />
            </div>
            <div>
              <label htmlFor={`pay-method-${invoice.id}`} className={LABEL}>Method</label>
              <select id={`pay-method-${invoice.id}`} value={method}
                onChange={(e) => setMethod(e.target.value as RecordMethod)} className={FIELD}>
                {RECORD_METHODS.map((m) => (
                  <option key={m} value={m}>{METHOD_LABELS[m]}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`pay-date-${invoice.id}`} className={LABEL}>Received</label>
              <input id={`pay-date-${invoice.id}`} type="date" max={today} value={receivedOn}
                onChange={(e) => setReceivedOn(e.target.value)} className={FIELD} />
            </div>
          </div>
          <div>
            <label htmlFor={`pay-note-${invoice.id}`} className={LABEL}>Note (optional)</label>
            <input id={`pay-note-${invoice.id}`} type="text" maxLength={300} value={note}
              onChange={(e) => setNote(e.target.value)} className={FIELD} />
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={sendReceipt} onChange={(e) => setSendReceipt(e.target.checked)} />
            Email a receipt to the client
          </label>
          <p className="text-xs text-muted">Balance due: {formatCents(summary.balanceCents)}</p>
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void recordPayment()}>
            {busy ? "Saving…" : "Record payment"}
          </button>
        </div>
      )}

      {section === "edit" && (
        <div className="space-y-3 border border-border p-4">
          <p className="text-xs text-muted">
            This invoice has payments or booked sessions, so only the due date and payment methods can change.
          </p>
          <div>
            <label htmlFor={`edit-due-${invoice.id}`} className={LABEL}>Due date</label>
            <input id={`edit-due-${invoice.id}`} type="date" value={editDue}
              onChange={(e) => setEditDue(e.target.value)} className={FIELD} />
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            {DIRECT_METHODS.filter((m) => setup.configuredMethods.includes(m)).map((m) => (
              <label key={m} className="flex items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={editMethods.includes(m)}
                  onChange={() =>
                    setEditMethods(editMethods.includes(m) ? editMethods.filter((x) => x !== m) : [...editMethods, m])
                  }
                />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </div>
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void saveLimitedEdit()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      {section === "history" && (
        <div className="space-y-2 border border-border p-4 text-sm">
          {invoice.invoice_payments.length === 0 ? (
            <p className="text-muted">No payments yet.</p>
          ) : (
            invoice.invoice_payments
              .slice()
              .sort((a, b) => a.received_on.localeCompare(b.received_on))
              .map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-foreground">
                    {formatCents(p.amount_cents)} · {METHOD_LABELS[p.method]} · {formatDateOnly(p.received_on)}
                    {p.note ? <span className="text-muted"> · {p.note}</span> : null}
                  </span>
                  {confirmUndo === p.id ? (
                    <span className="flex gap-3">
                      <button type="button" className="text-xs text-red-700 hover:underline" disabled={busy} onClick={() => void undo(p.id)}>
                        Confirm undo
                      </button>
                      <button type="button" className={LINK} onClick={() => setConfirmUndo(null)}>Cancel</button>
                    </span>
                  ) : (
                    <button type="button" className={LINK} onClick={() => setConfirmUndo(p.id)}>Undo</button>
                  )}
                </div>
              ))
          )}
          {invoice.invoice_reminders.length > 0 && (
            <div className="border-t border-border/60 pt-2 text-xs text-muted">
              {invoice.invoice_reminders
                .slice()
                .sort((a, b) => a.sent_at.localeCompare(b.sent_at))
                .map((r) => (
                  <p key={r.kind}>{REMINDER_LABELS[r.kind]} sent {formatBusinessDate(r.sent_at)}</p>
                ))}
            </div>
          )}
        </div>
      )}

      {notice && <p className="text-xs text-muted">{notice}</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
```

Check before moving on: `formatBusinessDate(iso)` takes an ISO instant (used that way in `lib/email.ts`), and `formatDateOnly(date)` takes `YYYY-MM-DD`. If either signature differs in `lib/format.ts`, adjust the call to match.

- [ ] **Step 6: Update `app/admin/invoices/InvoiceList.tsx`**

Keep `VoidButton` and `ResendButton` exactly as they are. Replace the imports, the `Invoice` type, `invoiceTotalCents` and the default export with:

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "@/lib/format";
import type { AppointmentType } from "@/app/admin/appointment-types/AppointmentTypeList";
import {
  canVoidDirect,
  directStatusLabel,
  formInitialFromInvoice,
  sumCents,
  summarizeDirectInvoice,
  type InvoiceForForm,
} from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";
import InvoiceForm from "./InvoiceForm";
import DirectInvoicePanel, { type PanelInvoice } from "./DirectInvoicePanel";

type InvoiceLineItem = { id: string; description: string; amount_cents: number; sort_order: number };

type Invoice = InvoiceForForm &
  PanelInvoice & {
    id: string;
    status: "draft" | "open" | "paid" | "void" | "uncollectible";
    invoice_number: string | null;
    session_date_time: string | null;
    booking_conflict: boolean;
    invoice_line_items: InvoiceLineItem[];
  };

type BookingOption = {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  status: string;
};

type FormState = null | { mode: "new" } | { mode: "edit" | "duplicate"; invoice: Invoice };

const BADGE = "ml-2 inline-block border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-[0.15em] text-muted";
```

(`VoidButton` and `ResendButton` follow here, unchanged. `useRouter` is still used by `VoidButton`.)

```tsx
export default function InvoiceList({
  initialInvoices,
  appointmentTypes,
  bookings,
  paymentSetup,
  today,
}: {
  initialInvoices: Invoice[];
  appointmentTypes: AppointmentType[];
  bookings: BookingOption[];
  paymentSetup: PaymentSetup;
  today: string; // business-timezone YYYY-MM-DD, computed on the server
}) {
  const [form, setForm] = useState<FormState>(null);

  function openForm(next: FormState) {
    setForm(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="space-y-8">
      {form ? (
        <InvoiceForm
          key={form.mode === "new" ? "new" : `${form.mode}-${form.invoice.id}`}
          appointmentTypes={appointmentTypes}
          bookings={bookings}
          paymentSetup={paymentSetup}
          initial={
            form.mode === "new"
              ? undefined
              : formInitialFromInvoice(form.invoice, form.mode, paymentSetup.configuredMethods)
          }
          editInvoiceId={form.mode === "edit" ? form.invoice.id : undefined}
          onDone={() => setForm(null)}
          onCancel={() => setForm(null)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setForm({ mode: "new" })}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          New invoice
        </button>
      )}

      {initialInvoices.length === 0 ? (
        <p className="text-muted">No invoices yet.</p>
      ) : (
        <div className="border-t border-border">
          {initialInvoices.map((invoice) => {
            const direct = invoice.payment_provider === "direct";
            const totalCents = sumCents(invoice.invoice_line_items);
            const summary = direct
              ? summarizeDirectInvoice({
                  status: invoice.status,
                  totalCents,
                  paidCents: sumCents(invoice.invoice_payments),
                  dueDate: invoice.due_date,
                  today,
                })
              : null;
            const canVoid = direct
              ? canVoidDirect({ status: invoice.status, paymentCount: invoice.invoice_payments.length }).ok
              : invoice.status === "open" || invoice.status === "draft";
            return (
              <div key={invoice.id} className="border-b border-border/60 py-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-foreground">
                      {invoice.client_name}
                      <span className={BADGE}>{direct ? "Direct" : "Stripe"}</span>
                      {invoice.invoice_number && (
                        <span className="ml-2 text-xs text-muted">{invoice.invoice_number}</span>
                      )}
                      <span
                        className={`ml-2 text-xs uppercase tracking-[0.15em] ${summary?.overdue ? "text-red-700" : "text-muted"}`}
                      >
                        {summary ? directStatusLabel(summary) : invoice.status}
                      </span>
                    </p>
                    <p className="text-sm text-muted">
                      {formatCents(totalCents)}
                      {invoice.due_date
                        ? ` · due ${new Date(`${invoice.due_date}T00:00:00`).toLocaleDateString("en-US")}`
                        : ""}
                    </p>
                    {invoice.session_date_time && (
                      <p className="text-sm text-muted">{invoice.session_date_time}</p>
                    )}
                    {invoice.booking_conflict && (
                      <p className="text-sm text-red-700">⚠ Slot no longer available — needs rescheduling</p>
                    )}
                  </div>
                  <div className="flex items-center gap-4">
                    {invoice.hosted_invoice_url && (
                      <a
                        href={invoice.hosted_invoice_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
                      >
                        View
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openForm({ mode: "duplicate", invoice })}
                      className="text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
                    >
                      Duplicate
                    </button>
                    {invoice.status === "open" && <ResendButton invoiceId={invoice.id} />}
                    {canVoid && <VoidButton invoiceId={invoice.id} />}
                  </div>
                </div>
                {direct && summary && (
                  <DirectInvoicePanel
                    invoice={invoice}
                    summary={summary}
                    today={today}
                    setup={paymentSetup}
                    onFullEdit={() => openForm({ mode: "edit", invoice })}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

The Stripe rows behave as before: Resend while open, Void while open or draft.

- [ ] **Step 7: Update `app/admin/invoices/page.tsx`**

Add imports:

```ts
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { EMPTY_PAYMENT_SETTINGS, paymentSetupOf } from "@/lib/paymentSettings";
import { businessToday } from "@/lib/directInvoiceStore";
```

Change the invoices select to:

```ts
      .select("*, invoice_line_items(*), invoice_payments(*), invoice_payment_reports(*), invoice_reminders(*)")
```

After the `Promise.all` (still after `requireAdmin()`), add:

```ts
  // Only the derived PaymentSetup goes to the client, never the numbers.
  let settings = EMPTY_PAYMENT_SETTINGS;
  try {
    settings = await getPaymentSettings(supabase);
  } catch (err) {
    console.error("payment settings load failed:", err);
  }
  const today = businessToday();
```

Pass the new props: `paymentSetup={paymentSetupOf(settings)}` and `today={today}`. If Task 9 left a temporary `paymentSetup` literal in `InvoiceList.tsx`, it's gone now.

- [ ] **Step 8: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass. If `tsc` complains that `initialInvoices` doesn't match `Invoice[]` (Supabase's `*` select is loosely typed), cast at the call site: `initialInvoices={(invoices ?? []) as never}`. Don't widen the `Invoice` type.

- [ ] **Step 9: Commit**

```bash
git add lib/directInvoices.ts tests/directInvoices.test.ts app/admin/invoices
git commit -m "Invoice list: direct status, payments panel, edit and duplicate

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Direct option when invoicing from a booking

**Files:**
- Create: `app/admin/bookings/ProviderChoice.tsx`
- Modify: `lib/adminBooking.ts`, `tests/adminBooking.test.ts`, `lib/adminBookingInvoice.ts`, `app/api/admin/bookings/route.ts`, `app/api/admin/bookings/[id]/invoice/route.ts`, `app/admin/bookings/new/PaymentFields.tsx`, `app/admin/bookings/new/AdminBookingForm.tsx`, `app/admin/bookings/new/page.tsx`, `app/admin/bookings/[id]/PaymentPanel.tsx`, `app/admin/bookings/[id]/BookingDetail.tsx`, `app/admin/bookings/[id]/page.tsx`, `app/admin/bookings/PaymentBadge.tsx`

**Interfaces:**
- Consumes: `RECORD_METHODS`, `METHOD_LABELS`, `addDaysToDate`, `DEFAULT_DUE_DAYS`, `type RecordMethod`, `type InvoiceProvider` (Task 2); `getPaymentSettings`, `configuredMethods`, `paymentSetupOf`, `EMPTY_PAYMENT_SETTINGS`, `PaymentSetup` (Task 3); `createDirectInvoice`, `sendDirectInvoiceEmails`, `businessToday` (Task 5).
- Produces:
  - `lib/adminBooking.ts`: `type PaymentMethod = RecordMethod` (adds `zelle`, `bank_transfer`); `PaymentInput`'s invoice variant gains `provider: InvoiceProvider`
  - `invoiceAdminBookings(p)` gains `provider: InvoiceProvider`
  - `ProviderChoice` component: `{ value: InvoiceProvider; onChange(v): void; setup: PaymentSetup; name: string }`
  - `PaymentState` gains `provider: InvoiceProvider`; `PaymentFields`, `PaymentPanel` and `BookingDetail` gain a `setup`/`paymentSetup: PaymentSetup` prop

- [ ] **Step 1: Write the failing tests** (in `tests/adminBooking.test.ts`, inside the `parseAdminBookingPayload` describe that holds "accepts valid payment and repeat")

```ts
  it("reads the invoice provider, defaulting to Stripe", () => {
    const pay = (payment: Record<string, unknown>) =>
      parseAdminBookingPayload({ ...valid, payment: { kind: "invoice", amountCents: 5000, dueDate: null, ...payment } });
    expect(pay({ provider: "direct" })).toMatchObject({ payment: { kind: "invoice", provider: "direct" } });
    expect(pay({})).toMatchObject({ payment: { kind: "invoice", provider: "stripe" } });
    expect(pay({ provider: "paypal" })).toMatchObject({ payment: { kind: "invoice", provider: "stripe" } });
  });
  it("accepts Zelle and bank transfer as recorded methods", () => {
    for (const method of ["zelle", "bank_transfer"]) {
      expect(
        parseAdminBookingPayload({ ...valid, payment: { kind: "paid", amountCents: 100, method } }),
      ).toMatchObject({ payment: { kind: "paid", method } });
    }
  });
```

Run: `npx vitest run tests/adminBooking.test.ts`
Expected: FAIL (no `provider`; `zelle` rejected).

- [ ] **Step 2: `lib/adminBooking.ts`**

```ts
import { RECORD_METHODS, type InvoiceProvider, type RecordMethod } from "./directInvoices";

// Same set as direct-invoice payments, so a booking marked paid by a direct
// invoice (lib/invoiceBookings.ts recordBookingsPaid) is a valid method here.
export type PaymentMethod = RecordMethod;
export type PaymentInput =
  | { kind: "free" }
  | { kind: "paid"; amountCents: number; method: PaymentMethod }
  | { kind: "invoice"; amountCents: number; dueDate: string | null; provider: InvoiceProvider };
```

Replace `const METHODS = ["cash", "venmo", "check", "other"];` with `const METHODS: readonly string[] = RECORD_METHODS;`. In `parsePayment`'s invoice branch return:

```ts
    return { kind: "invoice", amountCents: v.amountCents, dueDate, provider: v.provider === "direct" ? "direct" : "stripe" };
```

Run: `npx vitest run tests/adminBooking.test.ts` — Expected: PASS.

- [ ] **Step 3: Direct branch in `lib/adminBookingInvoice.ts`**

Add `provider: InvoiceProvider;` to `invoiceAdminBookings`'s parameter type. Right after the `lineItems` are built (inside the `try`), add:

```ts
    if (p.provider === "direct") return await invoiceBookingsDirect(p, lineItems);
```

and add this function to the file:

```ts
// Direct (no-Stripe) version: same line items and bookings.invoice_id link,
// so coverage, cancel-voiding and booking-paid recording keep working.
// The sessions already exist, so the invoice carries no line_bookings.
async function invoiceBookingsDirect(
  p: Parameters<typeof invoiceAdminBookings>[0],
  lineItems: { description: string; amountCents: number }[],
): Promise<{ ok: true; hostedInvoiceUrl: string } | { ok: false; error: string }> {
  const supabase = getSupabaseClient();
  const settings = await getPaymentSettings(supabase);
  const methods = configuredMethods(settings);
  if (methods.length === 0) return { ok: false, error: "Set up a payment method in Payment details first." };
  const created = await createDirectInvoice(supabase, {
    clientName: p.clientName,
    clientEmail: p.clientEmail,
    clientPhone: p.clientPhone,
    bookingId: p.bookings[0].id,
    lineItems,
    sourceLines: lineItems.map((i) => ({ description: i.description, date: null, amountCents: i.amountCents, booking: null })),
    lineBookings: [],
    bookingNotes: null,
    location: null,
    dueDate: p.dueDate ?? addDaysToDate(businessToday(), DEFAULT_DUE_DAYS),
    methods,
    depositCents: null,
    autoReminders: true,
    billedBookingIds: p.bookings.map((b) => b.id),
  });
  if (!created.ok) return { ok: false, error: created.error };
  const sent = await sendDirectInvoiceEmails(created.invoice, settings, { updated: false });
  if (!sent.clientOk) console.error(`Direct invoice ${created.invoice.id} email failed (invoice still created).`);
  return { ok: true, hostedInvoiceUrl: created.invoice.hosted_invoice_url! };
}
```

Imports to add: `addDaysToDate`, `DEFAULT_DUE_DAYS`, `type InvoiceProvider` from `@/lib/directInvoices`; `configuredMethods` from `@/lib/paymentSettings`; `getPaymentSettings` from `@/lib/paymentSettingsStore`; `createDirectInvoice`, `sendDirectInvoiceEmails`, `businessToday` from `@/lib/directInvoiceStore`. (The Stripe path also logs rather than fails on an email error, so the two match.)

- [ ] **Step 4: Pass the provider through the routes**

`app/api/admin/bookings/route.ts`, in the `invoiceAdminBookings({...})` call: add `provider: payload.payment.provider,`.

`app/api/admin/bookings/[id]/invoice/route.ts`: change the destructure to `const { amountCents, dueDate, includeSeries, provider } = body;`, add after the `includeSeries` check:

```ts
  if (provider !== undefined && provider !== "stripe" && provider !== "direct") {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
```

and add `provider: provider === "direct" ? "direct" : "stripe",` to the `invoiceAdminBookings({...})` call.

- [ ] **Step 5: `app/admin/bookings/ProviderChoice.tsx`**

```tsx
"use client";

import type { InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

// Stripe vs Direct radio pair shared by the new-booking form and the
// booking detail's "Send invoice".
export default function ProviderChoice({
  value,
  onChange,
  setup,
  name,
}: {
  value: InvoiceProvider;
  onChange: (next: InvoiceProvider) => void;
  setup: PaymentSetup;
  name: string;
}) {
  const directAvailable = setup.configuredMethods.length > 0;
  return (
    <div className="flex flex-wrap gap-6 text-sm text-foreground">
      <label className={`flex items-center gap-2 ${directAvailable ? "" : "text-muted"}`}>
        <input
          type="radio"
          name={name}
          checked={value === "direct"}
          disabled={!directAvailable}
          onChange={() => onChange("direct")}
        />
        Direct (no fees)
        {!directAvailable && (
          <a href="/admin/payment-details" className="text-xs text-accent hover:underline">
            set up
          </a>
        )}
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" name={name} checked={value === "stripe"} onChange={() => onChange("stripe")} />
        Stripe (card, ~3% fee)
      </label>
    </div>
  );
}
```

- [ ] **Step 6: New-booking form**

`app/admin/bookings/new/PaymentFields.tsx`:
1. Add `provider: InvoiceProvider;` to `PaymentState`; import `type InvoiceProvider`, `RECORD_METHODS`, `METHOD_LABELS` from `@/lib/directInvoices`, `type PaymentSetup` from `@/lib/paymentSettings` and `ProviderChoice` from `../ProviderChoice`.
2. Add a `setup: PaymentSetup` prop.
3. Replace the four hard-coded `<option>`s with `{RECORD_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}`.
4. Below the amount/method grid, when `value.kind === "invoice"`, render:

```tsx
        <div className="mt-4">
          <ProviderChoice
            name="booking-invoice-provider"
            value={value.provider}
            onChange={(provider) => set({ provider })}
            setup={setup}
          />
        </div>
```

`app/admin/bookings/new/AdminBookingForm.tsx`:
1. Add a `paymentSetup: PaymentSetup` prop.
2. Initial `payment` state and the reset at the end of a successful submit both gain `provider: paymentSetup.defaultProvider`.
3. In `buildPayment`, the invoice return becomes `{ kind: "invoice", amountCents, dueDate: payment.dueDate || null, provider: payment.provider }`.
4. Pass `setup={paymentSetup}` to `<PaymentFields>`.

`app/admin/bookings/new/page.tsx` (after `requireAdmin()`):

```ts
  let paymentSettings = EMPTY_PAYMENT_SETTINGS;
  try {
    paymentSettings = await getPaymentSettings(supabase);
  } catch (err) {
    console.error("payment settings load failed:", err);
  }
```

and pass `paymentSetup={paymentSetupOf(paymentSettings)}` to `<AdminBookingForm>`.

- [ ] **Step 7: Booking detail**

`app/admin/bookings/[id]/PaymentPanel.tsx`:
1. Add a `setup: PaymentSetup` prop and `const [provider, setProvider] = useState<InvoiceProvider>(setup.defaultProvider);`.
2. Replace the four hard-coded `<option>`s with the `RECORD_METHODS.map` from Step 6.
3. Add `provider` to the `sendInvoice` request body.
4. Above the "Include the rest of the series" checkbox, render `<ProviderChoice name="detail-invoice-provider" value={provider} onChange={setProvider} setup={setup} />`.

`app/admin/bookings/[id]/BookingDetail.tsx`: add a `paymentSetup: PaymentSetup` prop and pass `setup={paymentSetup}` to `<PaymentPanel>`.

`app/admin/bookings/[id]/page.tsx`: load settings the same way as Step 6's `page.tsx` (after `requireAdmin()`), and pass `paymentSetup={paymentSetupOf(paymentSettings)}` to `<BookingDetail>`.

- [ ] **Step 8: Payment badge labels**

In `app/admin/bookings/PaymentBadge.tsx`, import `METHOD_LABELS` from `@/lib/directInvoices` and change the method line to:

```ts
    if (payment.method) {
      parts.push((METHOD_LABELS as Record<string, string>)[payment.method] ?? capitalize(payment.method));
    }
```

(`"stripe"` isn't in `METHOD_LABELS`, so it still shows as "Stripe".)

- [ ] **Step 9: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass. `tsc` will point at any other `PaymentFields` / `PaymentPanel` / `BookingDetail` caller missing the new prop; there should be none besides the ones above.

- [ ] **Step 10: Commit**

```bash
git add lib/adminBooking.ts tests/adminBooking.test.ts lib/adminBookingInvoice.ts app/api/admin/bookings app/admin/bookings
git commit -m "Offer direct invoices when invoicing from a booking

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Automatic reminders

**Files:**
- Modify: `lib/directInvoices.ts`, `tests/directInvoices.test.ts`, `lib/email.ts`
- Create: `lib/invoiceReminders.ts`, `app/api/cron/send-invoice-reminders/route.ts`, `.github/workflows/send-invoice-reminders.yml`

**Interfaces:**
- Consumes: `pickReminder`, `sumCents`, `addDaysToDate`, `REMINDER_LABELS` (Tasks 2, 10); `getPaymentSettings`, `directMethodEmailLines` (Task 3); `businessToday` (Task 5); `sendOwnerNote` (Task 8).
- Produces:
  - `reminderForInvoice({ dueDate, createdAt, today, totalCents, paidCents, sent, openReports }): ReminderKind | null`
  - `sendInvoiceReminderEmail(params)` in `lib/email.ts`
  - `sendDueInvoiceReminders(supabase?): Promise<{ checked: number; sent: number; failed: number }>`

- [ ] **Step 1: Write the failing test** (append to `tests/directInvoices.test.ts`; add `reminderForInvoice` and `type ReminderKind` to the import)

```ts
describe("reminderForInvoice", () => {
  const base = {
    dueDate: "2026-12-20" as string | null,
    createdAt: "2026-12-01T18:00:00Z",
    today: "2026-12-21",
    totalCents: 10000,
    paidCents: 0,
    sent: [] as ReminderKind[],
    openReports: 0,
  };
  it("picks the reminder that's due", () => {
    expect(reminderForInvoice(base)).toBe("overdue_1");
  });
  it("sends nothing without a due date or a balance", () => {
    expect(reminderForInvoice({ ...base, dueDate: null })).toBeNull();
    expect(reminderForInvoice({ ...base, paidCents: 10000 })).toBeNull();
  });
  it("pauses while a client payment report is open", () => {
    expect(reminderForInvoice({ ...base, openReports: 1 })).toBeNull();
  });
  it("uses the business-time creation date", () => {
    // 03:00 UTC on Dec 18 is still Dec 17 in Chicago — the before_due day itself.
    expect(reminderForInvoice({ ...base, today: "2026-12-17", createdAt: "2026-12-18T03:00:00Z" })).toBe("before_due");
  });
});
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: FAIL (not exported).

- [ ] **Step 2: Implement** (append to `lib/directInvoices.ts`, and add `import { utcIsoToBusinessDate } from "@/lib/scheduling";` at the top — `lib/scheduling.ts` is already imported by client-safe `lib/format.ts`)

```ts
export function reminderForInvoice(p: {
  dueDate: string | null;
  createdAt: string; // ISO instant
  today: string;
  totalCents: number;
  paidCents: number;
  sent: ReminderKind[];
  openReports: number;
}): ReminderKind | null {
  if (!p.dueDate || p.totalCents - p.paidCents <= 0) return null;
  return pickReminder({
    dueDate: p.dueDate,
    today: p.today,
    createdOn: utcIsoToBusinessDate(p.createdAt),
    sent: p.sent,
    paused: p.openReports > 0,
  });
}
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: PASS.

- [ ] **Step 3: `sendInvoiceReminderEmail` in `lib/email.ts`** (after `sendInvoicePaymentReceiptEmail`)

```ts
// Automatic reminder for an unpaid direct invoice (lib/invoiceReminders.ts).
// Like the invoice email, it lists only email-safe payment details.
export async function sendInvoiceReminderEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceNumber: string;
  kind: "before_due" | "overdue_1" | "overdue_7";
  balanceCents: number;
  dueDate: string; // YYYY-MM-DD
  invoiceUrl: string;
  methodLines: string[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const n = params.invoiceNumber;
  const balance = formatCents(params.balanceCents);
  const due = formatDateOnly(params.dueDate);
  const copy = {
    before_due: {
      subject: `Reminder: invoice ${n} is due ${due}`,
      heading: "A friendly reminder",
      intro: `Just a heads-up that invoice ${n} (${balance}) is due on ${due}.`,
    },
    overdue_1: {
      subject: `Invoice ${n} is past due`,
      heading: "Your invoice is past due",
      intro: `Invoice ${n} was due on ${due}, and ${balance} is still outstanding.`,
    },
    overdue_7: {
      subject: `Final reminder: invoice ${n}`,
      heading: "Final reminder",
      intro: `Invoice ${n} was due on ${due}, and ${balance} is still outstanding. Please send payment as soon as you can, or reply if something has come up.`,
    },
  }[params.kind];
  return sendClientEmail({
    to: params.clientEmail,
    subject: copy.subject,
    content: {
      preheader: `${balance} outstanding.`,
      eyebrow: "Invoice reminder",
      heading: copy.heading,
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [copy.intro],
      details: [
        { label: "Invoice", value: n },
        { label: "Due", value: due },
        { label: "Balance due", value: balance },
      ],
      button: { label: "View invoice & payment options", url: params.invoiceUrl },
      outro: [
        "How to pay:",
        ...params.methodLines,
        "Already sent it? Thank you — tap “I've sent payment” on the invoice page so we know to look for it, or just reply to this email.",
      ],
    },
  });
}
```

- [ ] **Step 4: `lib/invoiceReminders.ts`**

```ts
// Daily job: emails the one reminder each unpaid direct invoice is due for.
// Decisions are in lib/directInvoices.ts (reminderForInvoice / pickReminder).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import {
  REMINDER_LABELS,
  addDaysToDate,
  reminderForInvoice,
  sumCents,
  type DirectMethod,
  type ReminderKind,
} from "@/lib/directInvoices";
import { businessToday } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { directMethodEmailLines } from "@/lib/paymentSettings";
import { sendInvoiceReminderEmail, sendOwnerNote } from "@/lib/email";
import { formatCents } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";

type ReminderRow = {
  id: string;
  client_name: string;
  client_email: string;
  invoice_number: string;
  due_date: string | null;
  created_at: string;
  hosted_invoice_url: string | null;
  payment_methods: DirectMethod[];
  invoice_line_items: { amount_cents: number }[];
  invoice_payments: { amount_cents: number }[];
  invoice_reminders: { kind: ReminderKind }[];
  invoice_payment_reports: { resolved_at: string | null }[];
};

export async function sendDueInvoiceReminders(
  supabase: SupabaseClient = getSupabaseClient(),
): Promise<{ checked: number; sent: number; failed: number }> {
  const today = businessToday();
  const { data, error } = await supabase
    .from("invoices")
    .select(
      "id, client_name, client_email, invoice_number, due_date, created_at, hosted_invoice_url, payment_methods, invoice_line_items(amount_cents), invoice_payments(amount_cents), invoice_reminders(kind), invoice_payment_reports(resolved_at)",
    )
    .eq("payment_provider", "direct")
    .eq("status", "open")
    .eq("auto_reminders", true)
    .not("due_date", "is", null)
    // Nothing fires earlier than 3 days before the due date.
    .lte("due_date", addDaysToDate(today, 3));
  if (error) throw error;
  const rows = (data ?? []) as ReminderRow[];
  if (rows.length === 0) return { checked: 0, sent: 0, failed: 0 };

  const settings = await getPaymentSettings(supabase);
  let sent = 0;
  let failed = 0;
  for (const inv of rows) {
    const totalCents = sumCents(inv.invoice_line_items);
    const paidCents = sumCents(inv.invoice_payments);
    const kind = reminderForInvoice({
      dueDate: inv.due_date,
      createdAt: inv.created_at,
      today,
      totalCents,
      paidCents,
      sent: inv.invoice_reminders.map((r) => r.kind),
      openReports: inv.invoice_payment_reports.filter((r) => r.resolved_at === null).length,
    });
    if (!kind || !inv.hosted_invoice_url || !inv.due_date) continue;

    // Claim first: the (invoice_id, kind) primary key turns an overlapping
    // run into a no-op instead of a second email.
    const { error: claimError } = await supabase.from("invoice_reminders").insert({ invoice_id: inv.id, kind });
    if (claimError) {
      if (claimError.code !== "23505") {
        console.error(`Reminder claim failed for invoice ${inv.id}:`, claimError);
        failed++;
      }
      continue;
    }

    const balanceCents = totalCents - paidCents;
    const result = await sendInvoiceReminderEmail({
      clientName: inv.client_name,
      clientEmail: inv.client_email,
      invoiceNumber: inv.invoice_number,
      kind,
      balanceCents,
      dueDate: inv.due_date,
      invoiceUrl: inv.hosted_invoice_url,
      methodLines: directMethodEmailLines(inv.payment_methods, settings, inv.invoice_number),
    });
    if (!result.ok) {
      console.error(`Invoice reminder email failed for ${inv.id}:`, result.error);
      // Release the claim so tomorrow's run tries again.
      await supabase.from("invoice_reminders").delete().eq("invoice_id", inv.id).eq("kind", kind);
      failed++;
      continue;
    }
    sent++;
    const copy = await sendOwnerNote({
      subject: `${REMINDER_LABELS[kind]} sent — ${inv.invoice_number}`,
      lines: [
        `${REMINDER_LABELS[kind]} sent to ${inv.client_name} for ${inv.invoice_number}, ${formatCents(balanceCents)} outstanding.`,
      ],
      link: { label: "Invoices", url: `${SITE_URL}/admin/invoices` },
    });
    if (!copy.ok) console.error("Reminder owner copy failed:", copy.error);
  }
  return { checked: rows.length, sent, failed };
}
```

- [ ] **Step 5: Cron route** `app/api/cron/send-invoice-reminders/route.ts`

```ts
import { sendDueInvoiceReminders } from "@/lib/invoiceReminders";

// Same CRON_SECRET bearer auth as /api/cron/send-session-reminders.
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized.", { status: 401 });
  }

  try {
    const result = await sendDueInvoiceReminders();
    return Response.json(result);
  } catch (err) {
    console.error("Invoice reminder cron failed:", err);
    return Response.json({ error: "Failed." }, { status: 500 });
  }
}
```

- [ ] **Step 6: Workflow** `.github/workflows/send-invoice-reminders.yml`

```yaml
name: Send Invoice Reminders

# Daily, same authenticated-endpoint pattern as send-session-reminders.yml.
# 15:00 UTC is 9 AM Central in winter and 10 AM in summer; a one-hour DST
# drift is fine for a reminder email. Reuses the CRON_SECRET secret.
on:
  schedule:
    - cron: "0 15 * * *"
  workflow_dispatch: {}

concurrency:
  group: send-invoice-reminders
  cancel-in-progress: false

jobs:
  remind:
    runs-on: ubuntu-latest
    steps:
      - name: Call invoice reminder endpoint
        env:
          CRON_SECRET: ${{ secrets.CRON_SECRET }}
        run: |
          if ! status=$(curl -s -o /tmp/response.txt -w "%{http_code}" \
            -H "Authorization: Bearer $CRON_SECRET" \
            https://zkjfilms.com/api/cron/send-invoice-reminders); then
            echo "curl failed to reach the endpoint (network/DNS/TLS error)."
            exit 1
          fi
          echo "HTTP status: $status"
          cat /tmp/response.txt
          if [ "$status" -ge 400 ]; then
            echo "Invoice reminder endpoint returned an error status."
            exit 1
          fi
```

- [ ] **Step 7: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass. Also confirm no middleware/proxy blocks `/api/cron/*`: `ls middleware.ts proxy.ts` should print nothing (true when this plan was written); if one exists, make sure it lets `/api/cron/send-invoice-reminders` through the same way as `/api/cron/send-session-reminders`.

- [ ] **Step 8: Commit**

```bash
git add lib/directInvoices.ts tests/directInvoices.test.ts lib/email.ts lib/invoiceReminders.ts app/api/cron/send-invoice-reminders .github/workflows/send-invoice-reminders.yml
git commit -m "Send automatic reminders for unpaid direct invoices

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Today dashboard and client history

**Files:**
- Modify: `lib/directInvoices.ts`, `tests/directInvoices.test.ts`, `app/admin/page.tsx`, `app/admin/clients/[bookingId]/page.tsx`

**Interfaces:**
- Consumes: `sumCents`, `summarizeDirectInvoice`, `directStatusLabel` (Tasks 2, 10); `businessToday` (Task 5).
- Produces:
  - `invoiceBalanceCents(inv: { invoice_line_items?: { amount_cents: number }[] | null; invoice_payments?: { amount_cents: number }[] | null }): number`
  - `daysBetween(from: string, to: string): number` (YYYY-MM-DD dates)
  - `type OverdueDirect = { id: string; clientName: string; invoiceNumber: string; balanceCents: number; daysOverdue: number }`
  - `overdueDirectInvoices(rows, today): OverdueDirect[]`

- [ ] **Step 1: Write the failing tests** (append; add the three functions to the import)

```ts
describe("dashboard helpers", () => {
  const row = (o: Record<string, unknown>) => ({
    id: "i1",
    payment_provider: "direct",
    client_name: "Jane",
    invoice_number: "ZKJ-0001",
    due_date: "2026-12-01",
    invoice_line_items: [{ amount_cents: 10000 }],
    invoice_payments: [{ amount_cents: 2500 }],
    ...o,
  });
  it("balance subtracts payments; Stripe rows have none", () => {
    expect(invoiceBalanceCents(row({}))).toBe(7500);
    expect(invoiceBalanceCents({ invoice_line_items: [{ amount_cents: 10000 }] })).toBe(10000);
  });
  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-12-01", "2026-12-10")).toBe(9);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2); // across DST
  });
  it("lists overdue direct invoices with a balance, most overdue first", () => {
    const rows = [
      row({}),
      row({ id: "i2", due_date: "2026-11-20", invoice_number: "ZKJ-0002" }),
      row({ id: "i3", due_date: "2026-12-10" }), // due today: not overdue
      row({ id: "i4", invoice_payments: [{ amount_cents: 10000 }] }), // paid off
      row({ id: "i5", payment_provider: "stripe" }),
      row({ id: "i6", due_date: null }),
    ];
    expect(overdueDirectInvoices(rows, "2026-12-10")).toEqual([
      { id: "i2", clientName: "Jane", invoiceNumber: "ZKJ-0002", balanceCents: 7500, daysOverdue: 20 },
      { id: "i1", clientName: "Jane", invoiceNumber: "ZKJ-0001", balanceCents: 7500, daysOverdue: 9 },
    ]);
  });
});
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: FAIL.

- [ ] **Step 2: Implement** (append to `lib/directInvoices.ts`)

```ts
export function invoiceBalanceCents(inv: {
  invoice_line_items?: { amount_cents: number }[] | null;
  invoice_payments?: { amount_cents: number }[] | null;
}): number {
  return Math.max(0, sumCents(inv.invoice_line_items) - sumCents(inv.invoice_payments));
}

export function daysBetween(from: string, to: string): number {
  const utc = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

export type OverdueDirect = {
  id: string;
  clientName: string;
  invoiceNumber: string;
  balanceCents: number;
  daysOverdue: number;
};

export function overdueDirectInvoices(
  rows: {
    id: string;
    payment_provider: string | null;
    client_name: string;
    invoice_number: string | null;
    due_date: string | null;
    invoice_line_items?: { amount_cents: number }[] | null;
    invoice_payments?: { amount_cents: number }[] | null;
  }[],
  today: string,
): OverdueDirect[] {
  return rows
    .filter((r) => r.payment_provider === "direct" && r.due_date !== null && r.due_date < today)
    .map((r) => ({
      id: r.id,
      clientName: r.client_name,
      invoiceNumber: r.invoice_number ?? "",
      balanceCents: invoiceBalanceCents(r),
      daysOverdue: daysBetween(r.due_date!, today),
    }))
    .filter((r) => r.balanceCents > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
}
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: PASS.

- [ ] **Step 3: Today (`app/admin/page.tsx`)**

Change the open-invoices query to:

```ts
    supabase
      .from("invoices")
      .select("id, due_date, payment_provider, invoice_number, client_name, invoice_line_items(amount_cents), invoice_payments(amount_cents)")
      .eq("status", "open"),
```

Replace the `openTotal` computation with the balance, and compute the overdue direct list:

```ts
  const openTotal = invoices.reduce((sum, i) => sum + invoiceBalanceCents(i), 0);
  const overdueDirect = overdueDirectInvoices(invoices, today);
```

(Keep `overdue` as is — it still counts every overdue open invoice for the "· N overdue" text.) In the "Open invoices" card, under the existing `<p>` with the outstanding total, add:

```tsx
            {overdueDirect.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {overdueDirect.slice(0, 5).map((o) => (
                  <li key={o.id}>
                    <Link href="/admin/invoices" className="hover:text-foreground hover:underline">
                      {o.clientName} · {o.invoiceNumber} · {formatCents(o.balanceCents)} ·{" "}
                      <span className="text-red-700">
                        {o.daysOverdue} {o.daysOverdue === 1 ? "day" : "days"} overdue
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
```

Import `invoiceBalanceCents`, `overdueDirectInvoices` from `@/lib/directInvoices`.

- [ ] **Step 4: Client history (`app/admin/clients/[bookingId]/page.tsx`)**

Change the invoices select to:

```ts
          .select("id, status, due_date, hosted_invoice_url, created_at, payment_provider, invoice_number, invoice_line_items(amount_cents), invoice_payments(amount_cents)")
```

Compute `const today = businessToday();` once near the top of the component (after `requireAdmin()`), and replace the invoice row body with:

```tsx
            (invoicesRes.data ?? []).map((inv) => {
              const total = sumCents(inv.invoice_line_items as { amount_cents: number }[] | null);
              const direct = inv.payment_provider === "direct";
              const summary = direct
                ? summarizeDirectInvoice({
                    status: inv.status,
                    totalCents: total,
                    paidCents: sumCents(inv.invoice_payments as { amount_cents: number }[] | null),
                    dueDate: inv.due_date,
                    today,
                  })
                : null;
              return (
                <div key={inv.id} className={ROW}>
                  <span className="text-foreground">
                    {formatCents(total)} · {formatBusinessDate(inv.created_at)}
                    <span className="ml-2 text-xs text-muted">
                      {direct ? `Direct${inv.invoice_number ? ` ${inv.invoice_number}` : ""}` : "Stripe"}
                    </span>
                  </span>
                  <span className={`text-xs ${summary ? "" : "capitalize"} ${summary?.overdue ? "text-red-700" : "text-muted"}`}>
                    {summary ? directStatusLabel(summary) : inv.status}
                    {summary && summary.status === "partial" && ` · paid ${formatCents(summary.paidCents)}`}
                    {inv.hosted_invoice_url && (
                      <a href={inv.hosted_invoice_url} target="_blank" rel="noopener noreferrer" className="ml-3 text-accent hover:underline">
                        View
                      </a>
                    )}
                  </span>
                </div>
              );
            })
```

Imports: `sumCents`, `summarizeDirectInvoice`, `directStatusLabel` from `@/lib/directInvoices`; `businessToday` from `@/lib/directInvoiceStore`.

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass (including `tests/adminPageAuth.test.ts` — `businessToday()` isn't one of the guarded calls, but keep it after `requireAdmin()` anyway).

- [ ] **Step 6: Commit**

```bash
git add lib/directInvoices.ts tests/directInvoices.test.ts app/admin/page.tsx "app/admin/clients/[bookingId]/page.tsx"
git commit -m "Show direct-invoice balances and overdue list on Today and client history

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Payments CSV export

**Files:**
- Modify: `lib/directInvoices.ts`, `tests/directInvoices.test.ts`, `app/admin/invoices/page.tsx`
- Create: `app/api/admin/invoices/payments-export/route.ts`

**Interfaces:**
- Consumes: `paymentsCsv`, `type PaymentCsvRow`, `type RecordMethod` (Task 2); `businessToday` (Task 5); `oneRel` (`lib/relations.ts`).
- Produces: `parseExportRange({ from, to }, today): { from: string; to: string } | { error: string }`

- [ ] **Step 1: Write the failing test** (append; add `parseExportRange` to the import)

```ts
describe("parseExportRange", () => {
  it("defaults to this calendar year through today", () => {
    expect(parseExportRange({ from: null, to: null }, "2026-12-10")).toEqual({ from: "2026-01-01", to: "2026-12-10" });
    expect(parseExportRange({ from: "", to: "" }, "2026-12-10")).toEqual({ from: "2026-01-01", to: "2026-12-10" });
  });
  it("accepts a valid range", () => {
    expect(parseExportRange({ from: "2025-01-01", to: "2025-12-31" }, "2026-12-10")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });
  it("rejects bad or backwards dates", () => {
    expect(parseExportRange({ from: "1/1/2026", to: null }, "2026-12-10")).toHaveProperty("error");
    expect(parseExportRange({ from: "2026-12-01", to: "2026-11-01" }, "2026-12-10")).toHaveProperty("error");
  });
});
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: FAIL.

- [ ] **Step 2: Implement** (append to `lib/directInvoices.ts`; `DATE_RE` is already defined in this file for `parseRecordPayment`)

```ts
export function parseExportRange(
  p: { from: string | null; to: string | null },
  today: string,
): { from: string; to: string } | { error: string } {
  const from = p.from || `${today.slice(0, 4)}-01-01`;
  const to = p.to || today;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { error: "Invalid date range." };
  if (from > to) return { error: "The start date is after the end date." };
  return { from, to };
}
```

Run: `npx vitest run tests/directInvoices.test.ts` — Expected: PASS.

- [ ] **Step 3: Route** `app/api/admin/invoices/payments-export/route.ts`

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { oneRel } from "@/lib/relations";
import { parseExportRange, paymentsCsv, type RecordMethod } from "@/lib/directInvoices";
import { businessToday } from "@/lib/directInvoiceStore";

type InvoiceRef = { invoice_number: string | null; client_name: string };

// Direct-invoice payments as CSV for taxes. Stripe payments stay in
// Stripe's own reports.
export async function GET(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const url = new URL(request.url);
  const range = parseExportRange(
    { from: url.searchParams.get("from"), to: url.searchParams.get("to") },
    businessToday(),
  );
  if ("error" in range) return Response.json({ error: range.error }, { status: 400 });

  const { data, error } = await getSupabaseClient()
    .from("invoice_payments")
    .select("amount_cents, method, received_on, note, invoices(invoice_number, client_name)")
    .gte("received_on", range.from)
    .lte("received_on", range.to)
    .order("received_on", { ascending: true });
  if (error) {
    console.error("payments export failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const csv = paymentsCsv(
    (data ?? []).map((p) => {
      const inv = oneRel(p.invoices as InvoiceRef | InvoiceRef[] | null);
      return {
        receivedOn: p.received_on as string,
        invoiceNumber: inv?.invoice_number ?? null,
        clientName: inv?.client_name ?? "",
        method: p.method as RecordMethod,
        amountCents: p.amount_cents as number,
        note: (p.note as string | null) ?? null,
      };
    }),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payments-${range.from}-to-${range.to}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
```

If `oneRel`'s signature in `lib/relations.ts` differs from `oneRel<T>(rel: T | T[] | null): T | null`, match the existing call sites.

- [ ] **Step 4: Export form on the invoices page**

In `app/admin/invoices/page.tsx`, after `<InvoiceList … />`, add (plain GET form, so the admin cookie goes along and the browser downloads the file):

```tsx
      <form
        action="/api/admin/invoices/payments-export"
        method="get"
        className="mt-16 flex flex-wrap items-end gap-6 border-t border-border pt-8 text-sm"
      >
        <div>
          <label htmlFor="export-from" className="block text-xs uppercase tracking-[0.15em] text-muted">From</label>
          <input id="export-from" name="from" type="date" defaultValue={`${today.slice(0, 4)}-01-01`}
            className="mt-2 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent" />
        </div>
        <div>
          <label htmlFor="export-to" className="block text-xs uppercase tracking-[0.15em] text-muted">To</label>
          <input id="export-to" name="to" type="date" defaultValue={today}
            className="mt-2 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent" />
        </div>
        <button
          type="submit"
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Export payments (CSV)
        </button>
        <p className="w-full text-xs text-muted">
          Direct-invoice payments only. Stripe payments are in Stripe&apos;s own reports.
        </p>
      </form>
```

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit && npm test && npm run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add lib/directInvoices.ts tests/directInvoices.test.ts app/api/admin/invoices/payments-export app/admin/invoices/page.tsx
git commit -m "Add payments CSV export for direct invoices

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Final checks, docs and rollout notes

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-direct-invoices-design.md`

- [ ] **Step 1: Full verification**

Run each and read the output:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

Expected: all pass; the build lists `/invoice/[token]`, `/admin/payment-details`, `/api/cron/send-invoice-reminders` and `/api/admin/invoices/payments-export`.

- [ ] **Step 2: Security spot-checks**

```bash
grep -n "routing\|accountNumber\|account_number" lib/email.ts lib/invoiceReminders.ts
grep -rn "getPaymentSettings" app --include=*.tsx
grep -rn "\"use client\"" -l app | xargs grep -ln "PaymentSettings\b" || true
```

Expected:
- First grep: no matches.
- Second: only server files (`page.tsx` files and `app/invoice/[token]/page.tsx`).
- Third: no client component imports the full `PaymentSettings` type (they get `PaymentSetup`).

Also check every commit on the branch carries the right trailer:

```bash
git log main..HEAD --format='%h %s%n%b' | grep -E "^Co-Authored-By|^[0-9a-f]{7} "
```

Every subject line should be followed by `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. If one isn't, stop and tell the controller which commit, rather than rewriting history yourself.

- [ ] **Step 3: Update the spec's notes**

Append to `docs/superpowers/specs/2026-12-10-direct-invoices-design.md`:

```markdown
## Implementation notes (2026-12-10)

Built from `docs/superpowers/plans/2026-12-10-direct-invoices.md`. Differences from this design:
- No `total_cents` or `memo` columns: totals are summed from `invoice_line_items`; copy is fixed.
- Added `source_lines`, `client_phone`, `booking_notes`, `location` so edit and duplicate can re-fill the form.
- Tests are pure-function unit tests (this repo has no mocked route tests); route decisions live in tested helpers in `lib/directInvoices.ts` and `lib/paymentSettings.ts`.
- Linked bookings are marked paid only when the invoice is paid in full; undoing below full clears them.
- Duplicate drops the deposit along with dates and bookings.
```

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-12-10-direct-invoices-design.md
git commit -m "Note direct-invoice implementation differences in the spec

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Hand-off (controller, not a subagent)**

Do **not** push. Tell the owner, in this order:
1. Run `supabase/migrations/2026-12-10-direct-invoices.sql` in the Supabase SQL editor.
2. Then merge `direct-invoices` into `main` and push (Vercel deploys).
3. Fill in Admin → Paperwork → Payment details.
4. Live test: send a $1 direct invoice (with a book-on-payment line) to your own email. Open the page, tap "I've sent payment", record $0.50 then $0.50, and check the two receipts, the booked session, and the CSV export.

Save a memory note (`direct_invoices_feature.md`) with the branch, what's pending (SQL, payment details, live test) and the push order.
